/**
 * 오픈소스 디자인 에셋 → `src/design/*.gen.ts`.
 *
 *     node scripts/gen-design-assets.mjs [phosphor 패키지 경로] [twemoji 패키지 경로]
 *
 * 런타임 의존성을 늘리지 않으려고 **쓰는 것만** 문자열로 뽑아 커밋한다
 * (`gen-icons.mjs`와 같은 방식: 손으로 한 번 돌리고 결과를 커밋).
 *
 * - UI·카테고리 아이콘: @phosphor-icons/core 2.1.1 (MIT)
 * - 스티커·장르 그림:   @twemoji/svg 15.0.0 — 그림은 CC-BY 4.0(표기 의무), 묶음 코드는 MIT
 */
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const PHOSPHOR = process.argv[2] ?? join(ROOT, 'node_modules/@phosphor-icons/core');
const TWEMOJI = process.argv[3] ?? join(ROOT, 'node_modules/@twemoji/svg');
const OUT = join(ROOT, 'src', 'design');

/** 앱의 아이콘 이름 → Phosphor 이름. */
const UI = {
  luggage: 'suitcase-rolling', board: 'kanban', calendar: 'calendar-blank', map: 'map-trifold',
  plus: 'plus', minus: 'minus', more: 'dots-three', close: 'x',
  'chevron-left': 'caret-left', 'chevron-right': 'caret-right', 'chevron-up': 'caret-up', 'chevron-down': 'caret-down',
  clock: 'clock', wallet: 'wallet', receipt: 'receipt', pin: 'map-pin', link: 'link-simple',
  search: 'magnifying-glass', trash: 'trash', pencil: 'pencil-simple', chart: 'chart-bar', package: 'package',
  check: 'check', alert: 'warning', 'arrow-up-down': 'arrows-down-up', comment: 'chat-circle', camera: 'camera',
  route: 'path', drag: 'dots-six-vertical', sparkle: 'sparkle', chat: 'chats-circle', copy: 'copy', gift: 'gift',
  locate: 'gps', expand: 'corners-out', shrink: 'corners-in', info: 'info', lock: 'lock-simple',
  upload: 'upload-simple', palette: 'palette', eraser: 'eraser', hand: 'hand',
  undo: 'arrow-u-up-left', redo: 'arrow-u-up-right', square: 'square', circle: 'circle',
  line: 'line-segment', arrow: 'arrow-up-right', text: 'text-t', highlighter: 'highlighter', sticker: 'sticker',
  // 이모지가 하던 일을 넘겨받는 넷
  airplane: 'airplane-tilt', note: 'note', star: 'star', noodles: 'bowl-steam',
  cursor: 'cursor',
  // 지도의 시간 칩 (M68)
  walk: 'person-simple-walk', bus: 'bus',
};

/** 채운 모양이 필요한 UI 아이콘 — 활성 탭과 지도 토글. */
const UI_FILL = ['pin', 'luggage', 'board', 'calendar', 'map', 'chat', 'palette', 'chart', 'star', 'airplane', 'noodles', 'walk', 'bus'];

/** 카테고리 칸에 저장된 이모지 → 표지판 글리프. 키는 저장된 값 그대로다. */
const CATEGORY = {
  '📌': 'push-pin', '🚗': 'car-profile', '🍽️': 'fork-knife', '🏨': 'bed', '🎡': 'binoculars',
  '🛍️': 'shopping-bag', '☕': 'coffee', '🎁': 'gift', '🍚': 'bowl-food', '🍜': 'bowl-steam', '🚈': 'train-simple',
};

/** 드로우 스티커 24종 + 맛집 장르 + 「없음」. */
const EMOJI = [
  '📍', '⭐', '❤️', '👍', '🔥', '✅', '❓', '❗', '🍜', '🍣', '🍰', '☕', '🍺', '🏨', '🚃', '✈️',
  '🚗', '🎡', '⛩️', '🏯', '🛍️', '📷', '💰', '☀️', '🍖', '🥞', '🍚', '🍶', '🍽️',
];

const inner = (svg) => svg.replace(/^[\s\S]*?<svg[^>]*>/, '').replace(/<\/svg>\s*$/, '').trim();
const ph = (name, weight) => {
  const file = `${name}${weight === 'regular' ? '' : `-${weight}`}.svg`;
  const body = inner(readFileSync(join(PHOSPHOR, 'assets', weight, file), 'utf8'));
  const single = /^<path d="([^"]+)"\/>$/.exec(body);
  if (!single) throw new Error(`${file}: 경로 하나짜리가 아니다`);
  return single[1];
};
const bare = (emoji) => emoji.replace(/\uFE0F/g, '');
const code = (emoji) => [...bare(emoji)].map((c) => c.codePointAt(0).toString(16)).join('-');
const record = (entries) => `{\n${entries.map(([k, v]) => `  ${JSON.stringify(k)}: ${JSON.stringify(v)},`).join('\n')}\n}`;
const HEAD = '// 자동 생성 — 손대지 말 것. `node scripts/gen-design-assets.mjs`\n';

mkdirSync(OUT, { recursive: true });
const ui = Object.entries(UI);
writeFileSync(
  join(OUT, 'icons.gen.ts'),
  `${HEAD}// Phosphor Icons 2.1.1 — MIT, Copyright (c) 2023 Phosphor Icons\n\n` +
    `export type IconName =\n${ui.map(([k]) => `  | '${k}'`).join('\n')};\n\n` +
    `export const ICON_REGULAR: Record<IconName, string> = ${record(ui.map(([k, n]) => [k, ph(n, 'regular')]))};\n\n` +
    `export const ICON_BOLD: Record<IconName, string> = ${record(ui.map(([k, n]) => [k, ph(n, 'bold')]))};\n\n` +
    `export const ICON_FILL: Partial<Record<IconName, string>> = ${record(UI_FILL.map((k) => [k, ph(UI[k], 'fill')]))};\n\n` +
    `/** 키는 FE0F를 뗀 이모지 — 저장된 값이 어느 쪽이든 같은 그림이 나온다. */\n` +
    `export const CATEGORY_GLYPH: Record<string, string> = ${record(Object.entries(CATEGORY).map(([e, n]) => [bare(e), ph(n, 'fill')]))};\n`,
);
writeFileSync(
  join(OUT, 'emoji.gen.ts'),
  `${HEAD}// Twemoji 15.0.0 — graphics CC-BY 4.0, Copyright Twitter, Inc and other contributors\n\n` +
    `/** 36×36 좌표계의 SVG 속. 키는 FE0F를 뗀 이모지. */\n` +
    `export const EMOJI_ART: Record<string, string> = ${record(
      EMOJI.map((e) => [bare(e), inner(readFileSync(join(TWEMOJI, `${code(e)}.svg`), 'utf8'))]),
    )};\n`,
);
console.log(`아이콘 ${ui.length} · 카테고리 ${Object.keys(CATEGORY).length} · 그림 ${EMOJI.length}`);
