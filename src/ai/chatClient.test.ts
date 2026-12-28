import { describe, expect, it } from 'vitest';
import { parseChatEvent, parseMessage, readEvents } from './chatClient';

/** 바이트를 아무 데서나 끊어서 흘려보낸다 — 네트워크가 그렇게 한다. */
function streamOf(source: string, size: number): ReadableStream<Uint8Array> {
  const bytes = new TextEncoder().encode(source);
  let at = 0;
  return new ReadableStream({
    pull(controller) {
      if (at >= bytes.length) return controller.close();
      controller.enqueue(bytes.slice(at, at + size));
      at += size;
    },
  });
}

async function collect(source: string, size: number): Promise<unknown[]> {
  const out: unknown[] = [];
  for await (const event of readEvents(streamOf(source, size))) out.push(event);
  return out;
}

describe('readEvents', () => {
  const source = ': ping\n\ndata: {"type":"text","text":"안녕"}\n\ndata: {"type":"text","text":"하세요"}\n\n';

  it.each([1, 2, 7, 4096])('%i바이트씩 와도 한글이 깨지지 않는다', async (size) => {
    expect(await collect(source, size)).toEqual([
      { type: 'text', text: '안녕' },
      { type: 'text', text: '하세요' },
    ]);
  });

  it('끝맺지 못한 덩이는 이벤트가 아니다', async () => {
    expect(await collect('data: {"type":"te', 4)).toEqual([]);
  });

  it('중간의 누군가 줄바꿈을 CRLF로 바꿔도 읽는다', async () => {
    expect(await collect(source.replace(/\n/g, '\r\n'), 3)).toHaveLength(2);
  });

  it('오래 조용하면 끊긴 줄로 본다', async () => {
    const silent = new ReadableStream<Uint8Array>({
      start: (controller) => controller.enqueue(new TextEncoder().encode(source)),
    });
    const seen: unknown[] = [];
    await expect(async () => {
      for await (const event of readEvents(silent, 30)) seen.push(event);
    }).rejects.toMatchObject({ kind: 'network' });
    expect(seen).toHaveLength(2);
  });
});

describe('parseChatEvent', () => {
  it('오류 이벤트는 서버의 말을 담아 던진다', () => {
    expect(() => parseChatEvent({ type: 'error', detail: '오늘 한도를 다 썼어요' })).toThrow(
      '오늘 한도를 다 썼어요',
    );
  });

  it('모르는 이벤트와 모양이 어긋난 이벤트는 흘려보낸다', () => {
    expect(parseChatEvent({ type: 'usage' })).toBeNull();
    expect(parseChatEvent({ type: 'done', chat: { id: 'a' } })).toBeNull();
    expect(parseChatEvent('text')).toBeNull();
  });
});

describe('parseMessage', () => {
  it('웹 주소가 아닌 출처는 링크가 되지 못한다', () => {
    const message = parseMessage({
      role: 'assistant',
      text: '답',
      citations: [
        { title: '나쁜 것', uri: 'javascript:alert(1)' },
        { title: '', uri: 'https://osaka-info.jp/' },
        { title: '중복', uri: 'https://osaka-info.jp/' },
      ],
      cards: [{ title: '우메다', columnName: '볼거리' }, { columnName: '이름 없음' }],
    });
    expect(message?.citations).toEqual([
      { title: 'https://osaka-info.jp/', uri: 'https://osaka-info.jp/' },
    ]);
    expect(message?.cards).toHaveLength(1);
  });

  it('함께 묻는 대화에서만 물은 사람이 있다', () => {
    expect(parseMessage({ role: 'user', text: '환전은요?', by: 'hoyabom' })?.by).toBe('hoyabom');
    expect(parseMessage({ role: 'user', text: '환전은요?' })?.by).toBeNull();
  });
});
