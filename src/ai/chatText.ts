/**
 * 대화 답의 아주 작은 서식 (M58).
 *
 * 마크다운 라이브러리를 들이지 않는다. 서버의 지시문이 「짧은 문단, 목록,
 * **굵게**」만 쓰게 하므로 그만큼만 읽으면 되고, 나머지 기호는 글자 그대로
 * 보인다. 결과는 HTML 문자열이 아니라 조각들이라, 모델이 무엇을 쓰든 화면에
 * 태그로 끼어들 수 없다.
 */

export interface TextSpan {
  text: string;
  bold: boolean;
}

export type TextBlock =
  | { kind: 'paragraph'; lines: TextSpan[][] }
  | { kind: 'heading'; line: TextSpan[] }
  | { kind: 'list'; ordered: boolean; start: number; items: TextSpan[][] };

export function parseSpans(line: string): TextSpan[] {
  const spans: TextSpan[] = [];
  let last = 0;
  for (const match of line.matchAll(/\*\*(\S(?:.*?\S)?)\*\*/g)) {
    if (match.index > last) spans.push({ text: line.slice(last, match.index), bold: false });
    spans.push({ text: match[1], bold: true });
    last = match.index + match[0].length;
  }
  // 쓰는 중이거나 멈춘 답은 굵은 글씨가 열린 채 끝난다 — 짝 없는 기호는 보이지 않는다.
  const rest = line.slice(last).replace(/(^|[^\p{L}\p{N}*])\*\*(?=\S|$)/u, '$1');
  if (rest !== '') spans.push({ text: rest, bold: false });
  return spans;
}

const BULLET = /^\s*[-*•]\s+(.*)$/;
const NUMBERED = /^\s*(\d{1,3})[.)]\s+(.*)$/;
const HEADING = /^#{1,6}\s+(.*)$/;

export function parseChatText(source: string): TextBlock[] {
  const blocks: TextBlock[] = [];
  /** 빈 줄은 문단만 끊는다 — 번호 목록은 항목 사이가 떠 있어도 한 목록이다. */
  let gap = true;

  for (const line of source.split('\n')) {
    if (line.trim() === '') {
      gap = true;
      continue;
    }
    const last = blocks[blocks.length - 1];
    const heading = HEADING.exec(line);
    const bullet = BULLET.exec(line);
    const numbered = NUMBERED.exec(line);

    if (heading) {
      blocks.push({ kind: 'heading', line: parseSpans(heading[1]) });
    } else if (bullet || numbered) {
      const ordered = numbered !== null;
      const item = parseSpans((bullet ? bullet[1] : numbered?.[2]) ?? '');
      if (last?.kind === 'list' && last.ordered === ordered) last.items.push(item);
      else blocks.push({ kind: 'list', ordered, start: Number(numbered?.[1] ?? 1), items: [item] });
    } else if (last?.kind === 'paragraph' && !gap) {
      last.lines.push(parseSpans(line));
    } else {
      blocks.push({ kind: 'paragraph', lines: [parseSpans(line)] });
    }
    gap = false;
  }
  return blocks;
}
