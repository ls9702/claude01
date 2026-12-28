/**
 * AI 대화의 통신 절반 (M58) — `chat.php`와 말하는 유일한 곳.
 *
 * | call             | request                                                |
 * | ---------------- | ------------------------------------------------------ |
 * | {@link listChats}  | `GET    chat.php?profile=`                           |
 * | {@link loadChat}   | `GET    chat.php?profile=&id=`                       |
 * | {@link deleteChat} | `DELETE chat.php?profile=&id=`                       |
 * | {@link stopChat}   | `POST   chat.php?profile=&id=&stop=1`                |
 * | {@link renameChat} | `POST   chat.php?profile=&id=&rename=1`              |
 * | {@link shareChat}  | `POST   chat.php?profile=&id=&share=1`               |
 * | {@link sendChat}   | `POST   chat.php?profile=[&id=]` → `text/event-stream` |
 *
 * 대화는 **서버에** 산다. 워크스페이스(동기화되는 여행 데이터)에 넣지 않은
 * 이유는 둘이다: 스키마가 얼어 있고, 병합 규칙이 필요한 데이터가 아니다 — 한
 * 번에 한 줄씩 덧붙일 뿐이다. 서버에 있으니 폰에서 묻고 노트북에서 이어 묻는다.
 *
 * `profile` 자리에는 사람 대신 {@link TOGETHER}가 올 수 있다 — 일행이 함께 묻는
 * 대화다 (M66).
 *
 * 답은 흘러온다(SSE). 연결이 끊겨도 서버는 답을 끝까지 써서 저장하므로, 화면은
 * {@link loadChat}으로 이어 붙인다 — 지하철에서 물어본 답이 사라지지 않는다.
 */

import type { ProfileId } from '../profile/profile';
import { loadSettings, normalizeBaseUrl } from '../sync/settings';
import {
  AiError,
  LATIN1_ONLY,
  aiEnabled,
  errorFromResponse,
  parseCitations,
  type AiCitation,
} from './aiClient';
import { parseSuggestions, type AiSuggestion } from './prompts';

/** 목록·불러오기·삭제 하나에 주는 시간. 답을 기다리는 일이 아니라서 짧다. */
const QUICK_TIMEOUT_MS = 15_000;

/** 한 질문의 최대 길이. 서버도 같은 수를 강제한다. */
export const MAX_CHAT_INPUT = 2000;

/** 제목의 최대 길이. 서버의 자동 제목과 같다. */
export const MAX_CHAT_TITLE = 40;

/** 일행이 함께 묻는 자리 (M66). */
export const TOGETHER = 'together';

/** 대화가 사는 자리 — 한 사람이거나, 모두이거나. */
export type ChatSeat = ProfileId | typeof TOGETHER;

export interface ChatMessage {
  role: 'user' | 'assistant';
  text: string;
  at: number;
  /** 함께 묻는 대화에서 이 말을 한 사람. 혼자 묻는 대화에는 없다. */
  by: string | null;
  citations: AiCitation[];
  /** AI가 보드에 담자고 내민 카드들. */
  cards: AiSuggestion[];
  /** 사람이 「멈추기」를 눌러 끊은 답. */
  stopped: boolean;
}

export interface ChatSummary {
  id: string;
  title: string;
  updatedAt: number;
  /** 서버가 아직 마지막 답을 쓰는 중이다. */
  pending: boolean;
}

export interface Chat extends ChatSummary {
  messages: ChatMessage[];
}

/** 답이 흘러오는 동안 화면이 받는 것들. */
export type ChatEvent =
  | { type: 'start'; chat: ChatSummary }
  | { type: 'searching'; query: string }
  | { type: 'text'; text: string }
  | { type: 'done'; chat: ChatSummary; message: ChatMessage };

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null;

const text = (value: unknown): string => (typeof value === 'string' ? value : '');
const num = (value: unknown): number => (typeof value === 'number' ? value : 0);

/* ------------------------------------------------------------------ *
 * 읽기
 * ------------------------------------------------------------------ */

function parseSummary(raw: unknown): ChatSummary | null {
  if (!isRecord(raw) || text(raw.id) === '') return null;
  return {
    id: text(raw.id),
    title: text(raw.title) || '새 대화',
    updatedAt: num(raw.updatedAt),
    pending: raw.pending === true,
  };
}

export function parseMessage(raw: unknown): ChatMessage | null {
  if (!isRecord(raw) || (raw.role !== 'user' && raw.role !== 'assistant')) return null;
  return {
    role: raw.role,
    text: text(raw.text),
    at: num(raw.at),
    by: text(raw.by) || null,
    citations: parseCitations(raw.citations),
    cards: parseSuggestions({ suggestions: raw.cards }),
    stopped: raw.stopped === true,
  };
}

/** 한 덩이의 SSE 데이터 → 이벤트. 모르는 것은 `null`(무시). `error`는 던진다. */
export function parseChatEvent(raw: unknown): ChatEvent | null {
  if (!isRecord(raw)) return null;
  if (raw.type === 'error') throw new AiError('server', text(raw.detail) || undefined);
  if (raw.type === 'text') return { type: 'text', text: text(raw.text) };
  if (raw.type === 'searching') return { type: 'searching', query: text(raw.query) };

  const chat = parseSummary(raw.chat);
  if (chat && raw.type === 'start') return { type: 'start', chat };
  const message = parseMessage(raw.message);
  if (chat && message && raw.type === 'done') return { type: 'done', chat, message };
  return null;
}

/**
 * 이만큼 아무 소식이 없으면 끊긴 줄이다.
 *
 * 서버는 할 말이 없어도 10초마다 `: ping`을 보낸다. 지하철에서는 연결이 끊겼다는
 * 소식조차 오지 않아서, 재지 않으면 「답을 쓰고 있어요…」가 영원히 떠 있다.
 */
export const STREAM_IDLE_MS = 35_000;

function within<T>(ms: number, work: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new AiError('network')), ms);
  });
  return Promise.race([work, late]).finally(() => clearTimeout(timer));
}

/**
 * 흘러오는 바이트를 SSE 덩이로 자른다.
 *
 * 네트워크는 덩이의 경계를 지켜 주지 않는다 — 한글 한 글자의 세 바이트가 두
 * 조각에 나뉘어 오기도 한다. 그래서 디코더는 `stream` 모드로 하나만 쓰고, 빈
 * 줄이 올 때까지 모은다.
 */
export async function* readEvents(
  body: ReadableStream<Uint8Array>,
  idleMs = STREAM_IDLE_MS,
): AsyncGenerator<unknown, void, undefined> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  try {
    for (;;) {
      const { done, value } = await within(idleMs, reader.read());
      buffer = (buffer + decoder.decode(value, { stream: !done })).replace(/\r\n/g, '\n');
      let end = buffer.indexOf('\n\n');
      while (end !== -1) {
        const chunk = buffer.slice(0, end);
        buffer = buffer.slice(end + 2);
        const data = chunk
          .split('\n')
          .filter((line) => line.startsWith('data:'))
          .map((line) => line.slice(5).trim())
          .join('\n');
        if (data !== '') yield JSON.parse(data) as unknown;
        end = buffer.indexOf('\n\n');
      }
      if (done) return;
    }
  } finally {
    // 화면이 먼저 떠난 경우 — 서버는 계속 쓰고, 여기서는 귀만 닫는다.
    void reader.cancel().catch(() => undefined);
  }
}

/* ------------------------------------------------------------------ *
 * 호출
 * ------------------------------------------------------------------ */

async function request(
  method: 'GET' | 'POST' | 'DELETE',
  query: Record<string, string>,
  signal: AbortSignal | undefined,
  body?: unknown,
): Promise<Response> {
  if (!aiEnabled()) throw new AiError('unavailable');
  const settings = loadSettings();
  if (!LATIN1_ONLY.test(settings.token)) throw new AiError('auth');

  const url = `${normalizeBaseUrl(settings.baseUrl)}/chat.php?${new URLSearchParams(query)}`;
  let response: Response;
  try {
    response = await fetch(url, {
      method,
      headers: {
        'X-Sync-Token': settings.token,
        ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal,
      cache: 'no-store',
      credentials: 'omit',
    });
  } catch (err) {
    const error = new AiError('network');
    error.cause = err;
    throw error;
  }
  if (!response.ok) throw await errorFromResponse(response);
  return response;
}

async function requestJson(
  method: 'GET' | 'POST' | 'DELETE',
  query: Record<string, string>,
  body?: unknown,
): Promise<unknown> {
  const response = await request(method, query, AbortSignal.timeout?.(QUICK_TIMEOUT_MS), body);
  try {
    return await response.json();
  } catch {
    throw new AiError('parse');
  }
}

/** 이 자리의 대화들, 최근 것부터. */
export async function listChats(seat: ChatSeat): Promise<ChatSummary[]> {
  const body = await requestJson('GET', { profile: seat });
  const raw = isRecord(body) && Array.isArray(body.chats) ? body.chats : [];
  return raw.map(parseSummary).filter((chat): chat is ChatSummary => chat !== null);
}

export async function loadChat(seat: ChatSeat, id: string): Promise<Chat> {
  const body = await requestJson('GET', { profile: seat, id });
  const summary = parseSummary(body);
  if (!summary || !isRecord(body) || !Array.isArray(body.messages)) throw new AiError('parse');
  return {
    ...summary,
    messages: body.messages.map(parseMessage).filter((m): m is ChatMessage => m !== null),
  };
}

export async function deleteChat(seat: ChatSeat, id: string): Promise<void> {
  await requestJson('DELETE', { profile: seat, id });
}

/** 쓰던 답을 멈춘다. 답의 `done`은 열려 있는 스트림으로 온다. */
export async function stopChat(seat: ChatSeat, id: string): Promise<void> {
  await requestJson('POST', { profile: seat, id, stop: '1' });
}

export async function renameChat(seat: ChatSeat, id: string, title: string): Promise<ChatSummary> {
  const chat = parseSummary(await requestJson('POST', { profile: seat, id, rename: '1' }, { title }));
  if (!chat) throw new AiError('parse');
  return chat;
}

/** 내 대화를 「함께」로 옮긴다. `name`은 지금까지의 내 질문에 붙는다. */
export async function shareChat(from: ProfileId, id: string, name: string): Promise<ChatSummary> {
  const chat = parseSummary(await requestJson('POST', { profile: from, id, share: '1' }, { name }));
  if (!chat) throw new AiError('parse');
  return chat;
}

/** 한 번의 질문. 답이 끝나면 돌아오고, `done` 없이 끊기면 `network`를 던진다. */
export async function sendChat(
  seat: ChatSeat,
  chatId: string | null,
  /** 함께 물을 때는 누가 묻는지도 — `by`는 화면이, `name`은 모델이 본다. */
  input: { text: string; context: string; by?: ProfileId; name?: string },
  onEvent: (event: ChatEvent) => void,
  signal: AbortSignal,
): Promise<void> {
  const query: Record<string, string> =
    chatId === null ? { profile: seat } : { profile: seat, id: chatId };
  const response = await within(STREAM_IDLE_MS, request('POST', query, signal, input));
  if (!response.body) throw new AiError('parse');

  let finished = false;
  try {
    for await (const raw of readEvents(response.body)) {
      const event = parseChatEvent(raw);
      if (!event) continue;
      onEvent(event);
      if (event.type === 'done') finished = true;
    }
  } catch (err) {
    if (err instanceof AiError) throw err;
    throw new AiError(err instanceof SyntaxError ? 'parse' : 'network');
  }
  if (!finished) throw new AiError('network');
}
