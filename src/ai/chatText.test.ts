import { describe, expect, it } from 'vitest';
import { parseChatText, parseSpans } from './chatText';

describe('parseSpans', () => {
  it('굵은 글씨만 떼어 낸다', () => {
    expect(parseSpans('여기는 **우메다**예요')).toEqual([
      { text: '여기는 ', bold: false },
      { text: '우메다', bold: true },
      { text: '예요', bold: false },
    ]);
  });

  it('쓰는 중이라 짝이 없는 별표는 숨기고, 곱셈과 태그는 글자 그대로다', () => {
    expect(parseSpans('**우메')).toEqual([{ text: '우메', bold: false }]);
    expect(parseSpans('**하나** 다음 **둘')).toEqual([
      { text: '하나', bold: true },
      { text: ' 다음 둘', bold: false },
    ]);
    expect(parseSpans('2**3')).toEqual([{ text: '2**3', bold: false }]);
    expect(parseSpans('<img src=x>')).toEqual([{ text: '<img src=x>', bold: false }]);
  });
});

describe('parseChatText', () => {
  it('문단과 목록을 나눈다', () => {
    const blocks = parseChatText('첫 줄\n둘째 줄\n\n다음 문단\n- 하나\n- 둘');
    expect(blocks.map((block) => block.kind)).toEqual(['paragraph', 'paragraph', 'list']);
    expect(blocks[0]).toMatchObject({ lines: [[{ text: '첫 줄' }], [{ text: '둘째 줄' }]] });
  });

  it('사이가 떠 있는 번호 목록도 한 목록이고, 시작 번호를 지킨다', () => {
    const blocks = parseChatText('3. 셋\n\n4. 넷');
    expect(blocks).toHaveLength(1);
    expect(blocks[0]).toMatchObject({ kind: 'list', ordered: true, start: 3 });
  });

  it('제목 기호는 벗기고, 가격의 하이픈은 목록이 아니다', () => {
    expect(parseChatText('## 둘째 날')[0]).toMatchObject({ kind: 'heading' });
    expect(parseChatText('-10도예요')[0].kind).toBe('paragraph');
  });
});
