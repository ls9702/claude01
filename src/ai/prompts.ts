/**
 * What we actually say to the model (M11) — pure, store-free, and tested.
 *
 * Every prompt in the app is built here rather than inside a component, for the
 * same reason `timeline/gap.ts` is not inside `EntryBlock`: a prompt is the
 * hard part of an AI feature, it is where the model's answer is won or lost,
 * and it must be inspectable without a browser.
 *
 * Three rules run through all of them:
 *
 * 1. **Korean out.** The whole UI is Korean; an English answer is a bug.
 * 2. **Bounded.** A workspace has no size limit and a trip can carry hundreds
 *    of cards. Every builder caps what it serializes and then caps the result
 *    again at {@link MAX_PROMPT_CHARS}, so one enormous trip can never turn
 *    into one enormous bill.
 * 3. **Facts only.** The prompts state what the plan *is* — times, distances,
 *    money — and never editorialize. The model is asked for judgement; giving
 *    it ours first only teaches it to agree.
 */

import { cardPoint } from '../map/airports';
import { clip } from '../utils/clip';
import type { GeoPoint, Id, Workspace } from '../types/models';
import { dayTitle } from '../timeline/dayLabel';
import { windowedDayEntries } from '../timeline/dayWindow';
import { dayGapsWindowed } from '../timeline/gap';
import { formatDistanceKm } from '../timeline/route';
import { sheetSpend } from '../utils/spend';
import { formatBudget } from '../utils/money';
import { formatDuration, formatTimeRange } from '../utils/time';

/** Ceiling for a finished prompt. Roughly a thousand tokens of Korean. */
export const MAX_PROMPT_CHARS = 4000;

/** How many existing card titles are worth showing as "we already have these". */
export const MAX_CONTEXT_CARDS = 30;

/** How many days of a sheet the review reads before it stops. */
export const MAX_REVIEW_DAYS = 14;

/** Longest single free-text field (a wish, a question) we forward. */
export const MAX_USER_TEXT = 500;

/**
 * Cuts `text` to `max` characters, marking the cut with `…`.
 *
 * Truncating in the middle of a Korean sentence is ugly but honest; padding
 * the model with half a plan and letting it assume the rest is worse.
 */
export function truncate(text: string, max: number = MAX_PROMPT_CHARS): string {
  const value = text.trim();
  if (max <= 0) return '';
  if (value.length <= max) return value;
  return `${clip(value, Math.max(0, max - 1)).trimEnd()}…`;
}

/** Joins non-empty lines and applies the global cap. */
const assemble = (lines: string[]): string =>
  truncate(lines.filter((line) => line !== '').join('\n'));

/**
 * `여행지: 오사카시, 오사카부, 일본` — or `''` when the trip has no 목적지 (M12).
 *
 * The **full** address, not {@link shortPlace}'s head: the chip on screen has
 * 4mm to work with and the model has none of that problem, and "오사카시" alone
 * would drop the one word that says which country it is in.
 */
function destinationLine(trip: { destination?: GeoPoint } | undefined): string {
  const address = trip?.destination?.address?.trim();
  return address ? `여행지: ${address}` : '';
}

/** 예산은 카드 한 장에 드는 돈 전부다. 몇 사람 몫인지 알아야 합칠 수 있다. */
const peopleLine = (people: number): string => `일행: ${people}명`;

/* ------------------------------------------------------------------ *
 * 추천 — 보드에 넣을 아이디어
 * ------------------------------------------------------------------ */

/** One row of the structured answer the suggest call asks for. */
export interface AiSuggestion {
  title: string;
  /** The column the model thinks it belongs in — matched by name, loosely. */
  columnName: string;
  memo?: string;
  durationMin?: number;
  budget?: number;
  /** 이미 낸 돈 — 보드에 담으면 예산이 아니라 지출로 적힌다 (M66). 대화만 준다. */
  paid?: number;
  /** 지도에서 찾을 현지 표기 이름. 담을 때 이것으로 위치를 찾는다 (M67). */
  place?: string;
  /** 현지 표기 주소. 웹에서 확인할 수 있는 대화만 준다 (M67). */
  address?: string;
}

/**
 * The JSON Schema that pins {@link AiSuggestion} down.
 *
 * `additionalProperties: false`는 장식이 아니다 — 없으면 API가 400으로 거절한다.
 * JSON Schema에 없는 낱말(예: `propertyOrdering`)도 마찬가지다.
 */
export const SUGGEST_SCHEMA = {
  type: 'object',
  properties: {
    suggestions: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          title: { type: 'string' },
          columnName: { type: 'string' },
          memo: { type: 'string' },
          durationMin: { type: 'integer' },
          budget: { type: 'integer' },
          place: { type: 'string' },
        },
        required: ['title', 'columnName'],
        additionalProperties: false,
      },
    },
  },
  required: ['suggestions'],
  additionalProperties: false,
} as const;

/** Standing rules for a 추천 answer. */
export const SUGGEST_SYSTEM =
  '당신은 한국인 여행자를 돕는 여행 플래너예요. place를 뺀 모든 값은 한국어로 쓰고, ' +
  '실제로 존재하는 장소·활동만 제안해요. columnName은 반드시 주어진 칸 이름 중 ' +
  '하나를 그대로 써요. durationMin은 분 단위 정수, budget은 일행 모두의 예상 비용을 ' +
  '합친 정수예요. 확실하지 않은 값은 아예 넣지 않아요.';

/**
 * "이런 걸 좋아해요" → 보드에 붙일 카드 후보.
 *
 * The existing card titles go in as a **dedup list**, not as inspiration: the
 * one thing that makes a suggestion useless is getting back the five things
 * already on the board.
 */
export function buildSuggestPrompt(
  workspace: Workspace,
  tripId: Id | undefined,
  userWish: string,
  people: number,
): string {
  const trip = tripId ? workspace.trips[tripId] : undefined;
  const columns = (trip?.columnOrder ?? [])
    .map((columnId) => workspace.columns[columnId])
    .filter((column): column is NonNullable<typeof column> => Boolean(column));

  const columnLine = columns.length
    ? columns.map((column) => `${column.icon} ${column.name}`).join(' / ')
    : '(칸 없음)';

  // Dedup by title, oldest first, capped — a board with 300 cards would
  // otherwise be the entire prompt.
  const seen = new Set<string>();
  const titles: string[] = [];
  for (const column of columns) {
    for (const cardId of column.cardOrder) {
      const card = workspace.cards[cardId];
      const title = card?.title.trim();
      if (!title || seen.has(title)) continue;
      seen.add(title);
      titles.push(title);
      if (titles.length >= MAX_CONTEXT_CARDS) break;
    }
    if (titles.length >= MAX_CONTEXT_CARDS) break;
  }

  const wish = truncate(userWish, MAX_USER_TEXT);

  return assemble([
    `여행 이름: ${trip?.title.trim() || '(이름 없음)'}`,
    // 「3월 오사카」 alone leaves the model guessing which 오사카; the 목적지
    // (M12) is the one fact that pins a suggestion to a real place.
    destinationLine(trip),
    peopleLine(people),
    `보드의 칸: ${columnLine}`,
    titles.length
      ? `이미 보드에 있는 카드(${titles.length}개, 중복 금지): ${titles.join(', ')}`
      : '보드가 아직 비어 있어요.',
    '',
    wish ? `여행자가 원하는 것: ${wish}` : '여행자가 특별히 말한 취향은 없어요.',
    '',
    '위 취향에 맞는 새 아이디어를 5~8개 제안해 주세요.',
    '- 이미 있는 카드와 겹치는 것은 빼요.',
    '- columnName은 위 「보드의 칸」 이름 중 하나를 그대로 골라요.',
    '- memo는 왜 추천하는지 한 줄(40자 이내)로 써요.',
    '- durationMin은 머무는 시간(분), budget은 일행 모두의 예상 비용을 합친 금액이에요. 모르면 생략해요.',
    '- place는 지도에서 찾을 이름이에요. 현지 표기로 지점과 도시까지 써요(예: 一蘭 道頓堀店 大阪). 한곳으로 정해지지 않는 활동이면 생략해요.',
    '- place 말고는 모두 한국어로 써요.',
  ]);
}

/**
 * Narrows a parsed `{suggestions:[…]}` body into rows we can render.
 *
 * The schema makes this *likely* to be right, not guaranteed — the model can
 * still hand back a number where a string was asked for. Anything without a
 * usable title is dropped rather than rendered as an empty card.
 */
export function parseSuggestions(json: unknown): AiSuggestion[] {
  if (typeof json !== 'object' || json === null) return [];
  const list = (json as { suggestions?: unknown }).suggestions;
  if (!Array.isArray(list)) return [];

  const rows: AiSuggestion[] = [];
  for (const raw of list) {
    if (typeof raw !== 'object' || raw === null) continue;
    const item = raw as Record<string, unknown>;
    const title = typeof item.title === 'string' ? item.title.trim() : '';
    if (!title) continue;

    const line = (value: unknown): string | undefined =>
      typeof value === 'string' && value.trim() ? value.trim() : undefined;
    const number = (value: unknown): number | undefined =>
      typeof value === 'number' && Number.isFinite(value) && value > 0
        ? Math.round(value)
        : undefined;

    rows.push({
      title,
      columnName: typeof item.columnName === 'string' ? item.columnName.trim() : '',
      memo: line(item.memo),
      durationMin: number(item.durationMin),
      budget: number(item.budget),
      paid: number(item.paid),
      place: line(item.place),
      address: line(item.address),
    });
  }
  return rows;
}

/* ------------------------------------------------------------------ *
 * 대화 — 지금 보고 있는 여행을 읽어 주기 (M58)
 * ------------------------------------------------------------------ */

/** Ceiling for the 여행 자료 attached to one chat turn. */
export const MAX_CHAT_CONTEXT_CHARS = 12_000;

/** How many card titles one column contributes to the 여행 자료. */
export const MAX_CHAT_CARDS_PER_COLUMN = 40;

/**
 * One sheet, serialized the way a person would read it out loud.
 *
 * The distances come from {@link dayGaps}, which is the same source the 이동
 * chips on the grid use — so the model can never be told something the screen
 * contradicts. A leg the user already covered with a 이동수단 card produces no
 * gap row, and rightly gets no comment.
 */
export function buildSheetContext(workspace: Workspace, sheetId: Id | undefined): string {
  const sheet = sheetId ? workspace.sheets[sheetId] : undefined;
  if (!sheet) return '';

  const trip = workspace.trips[sheet.tripId];
  const currency = trip?.currency ?? 'KRW';
  const lines: string[] = [
    `일정표: ${sheet.name}`,
    // The window rule, stated once (M16-B / B8). Without it the model reads a
    // day that ends 「01:30 심야 라멘」 as a list sorted wrongly, and spends one
    // of its six points telling the user to move a time that is already right.
    '(하루는 05:00에 시작해 다음 날 05:00에 끝나요. 목록 끝의 05시 이전 시각은 다음 날 새벽이에요.)',
    '',
  ];

  const dayIds = sheet.dayOrder.slice(0, MAX_REVIEW_DAYS);
  for (const [index, dayId] of dayIds.entries()) {
    const day = workspace.days[dayId];
    if (!day) continue;

    // The 05시 window, same as the grid and the map (M16-B): the AI reviews
    // the day the user sees, 새벽 일정 included at the end of it.
    const entries = windowedDayEntries(workspace, dayId, sheet.dayOrder).map((row) => row.entry);

    lines.push(`[${dayTitle(day, index)}${day.date ? ` · ${day.date}` : ''}]`);
    if (entries.length === 0) {
      lines.push('  (비어 있음)');
      continue;
    }

    // Gaps are keyed by the *earlier* entry, so one lookup per row places the
    // 이동 line directly under the stop it leaves from.
    const gaps = new Map(
      dayGapsWindowed(workspace, dayId, sheet.dayOrder).map((gap) => [gap.afterEntryId, gap]),
    );

    for (const entry of entries) {
      const card = workspace.cards[entry.cardId];
      const title = card?.title.trim() || '(제목 없음)';
      const located = card?.location ? '위치 있음' : '위치 없음';
      lines.push(`  ${formatTimeRange(entry.startMin, entry.durationMin)} ${title} (${located})`);

      const gap = gaps.get(entry.id);
      if (gap) {
        lines.push(
          `    → 다음 장소까지 직선 ${formatDistanceKm(gap.distanceKm)}, 사이 시간 ${
            gap.gapMin < 0 ? `${gap.gapMin}분(겹침)` : formatDuration(gap.gapMin)
          }`,
        );
      }
    }
  }

  if (sheet.dayOrder.length > dayIds.length) {
    lines.push(`(이하 ${sheet.dayOrder.length - dayIds.length}일 생략)`);
  }

  const totals = sheetSpend(workspace, sheet.id);
  lines.push(
    `예산 합계 ${formatBudget(totals.budget, currency)} / 지출 합계 ${formatBudget(
      totals.spent,
      currency,
    )}`,
  );

  return lines.filter((line) => line !== '').join('\n');
}

/** `2026-12-25 (금)` — 「이번 주말」이 언제인지는 기기의 날짜만 안다. */
export function todayLine(now: Date): string {
  const pad = (value: number): string => String(value).padStart(2, '0');
  const date = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
  return `오늘: ${date} (${'일월화수목금토'[now.getDay()]})`;
}

/**
 * 대화의 마지막 질문에 붙는 여행 자료.
 *
 * 보내는 것은 여행 이름·여행지·칸·카드 제목(과 위치가 비었는지)·일정표와 금액 합계뿐이다. **메모·
 * 사진·코멘트는 보내지 않는다** — 예약 번호나 사적인 말이 적히는 자리고, 없어도
 * 물음의 대부분은 답이 된다. 화면(`AiChatSheet`)도 똑같이 그렇게 말하고 있으니
 * 여기에 무언가를 더하면 그 문장도 함께 고친다.
 */
export function buildChatContext(
  workspace: Workspace,
  tripId: Id | undefined,
  sheetId: Id | undefined,
  people: number,
  now: Date = new Date(),
): string {
  const trip = tripId ? workspace.trips[tripId] : undefined;
  if (!trip) return `${todayLine(now)}\n고른 여행이 없어요.`;

  const lines = [
    todayLine(now),
    `여행: ${trip.title.trim() || '(이름 없음)'}`,
    destinationLine(trip),
    peopleLine(people),
    `통화: ${trip.currency}${trip.localCurrency ? ` (현지 ${trip.localCurrency})` : ''}`,
    '',
    '[보드의 칸과 카드]',
  ];
  for (const columnId of trip.columnOrder) {
    const column = workspace.columns[columnId];
    if (!column) continue;
    const titles = column.cardOrder
      .map((cardId) => workspace.cards[cardId]?.title.trim())
      .filter((title): title is string => Boolean(title));
    const shown = titles.slice(0, MAX_CHAT_CARDS_PER_COLUMN).join(', ');
    const rest = titles.length - MAX_CHAT_CARDS_PER_COLUMN;
    lines.push(
      `- ${column.name}${column.todo ? ' (체크리스트)' : ''}: ${shown || '(카드 없음)'}${rest > 0 ? ` 외 ${rest}개` : ''}`,
    );
  }

  // 「위치 넣어 줘」에 어느 카드를 다시 내밀어야 하는지 알려면 필요하다 (M67).
  const unplaced = trip.columnOrder
    .map((columnId) => workspace.columns[columnId])
    .filter((column) => column && !column.todo)
    .flatMap((column) => column.cardOrder.map((cardId) => workspace.cards[cardId]))
    .filter((card) => card?.title.trim() && !cardPoint(workspace, card))
    .map((card) => card.title.trim());
  if (unplaced.length > 0) {
    lines.push('', `위치가 없는 카드: ${unplaced.slice(0, MAX_CHAT_CARDS_PER_COLUMN).join(', ')}`);
  }

  const sheet = buildSheetContext(workspace, sheetId);
  if (sheet && workspace.sheets[sheetId as Id]?.tripId === trip.id) {
    lines.push('', '[지금 보고 있는 일정표]', sheet);
  }
  return truncate(lines.join('\n'), MAX_CHAT_CONTEXT_CHARS);
}
