import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';
import {
  emptyWorkspace,
  type BoardColumn,
  type Card,
  type CardComment,
  type CardExpense,
  type CardPhoto,
  type Day,
  type DrawElement,
  type DrawPage,
  type FlightLeg,
  type FundEntry,
  type GeoPoint,
  type Id,
  type MapEngine,
  type MemoMessage,
  type Millis,
  type Sheet,
  type TimelineEntry,
  type Tombstone,
  type Trip,
  type Workspace,
} from '../types/models';
import {
  FLIGHT_CARD_PREFIX,
  flightCardTitle,
  legDurationMin,
  legPlacements,
  planSheetDays,
  type LegKind,
  type LegPlacement,
  type SheetFlightOpts,
} from '../utils/flights';
import { clampPageTitle, copyPageTitle, nextPageTitle } from '../draw/pages';
import { clampOpacity } from '../draw/tools';
import { getActiveProfileId } from '../profile/profile';
import { engineToStore } from '../map/sheetEngine';
import {
  MAX_FUNDS_PER_TRIP,
  cleanFund,
  isoDayOf,
  liveFunds,
  monthBefore,
  type FundInput,
} from '../stats/funds';
import { newId } from '../utils/ids';
import { copySheetName } from '../utils/sheetName';
import { DAY_MIN, clampEntry, clampMove, snapMin } from '../utils/time';
import { idbStorage } from './persistMiddleware';
import { loadServerSession, workspaceStorageKey } from '../sync/session';

export type { SheetFlightOpts } from '../utils/flights';

/* ------------------------------------------------------------------ *
 * Mutation payload types (the public write API of the workspace)
 * ------------------------------------------------------------------ */

/**
 * Fields of a {@link Trip} that callers may change. Passing `undefined` for
 * `localCurrency` / `fxRate` clears the 현지 통화 pair (M7b), and `undefined`
 * for `destination` takes the trip off the map's default view (M12).
 */
export type TripPatch = Partial<
  Pick<Trip, 'title' | 'currency' | 'localCurrency' | 'fxRate' | 'destination'>
>;

/** Fields of a {@link BoardColumn} that callers may change. */
export type ColumnPatch = Partial<Pick<BoardColumn, 'name' | 'color' | 'icon'>>;

/**
 * Fields of a {@link Card} that callers may change. `columnId` is deliberately
 * absent — moving a card between columns must go through {@link moveCard} so
 * the `cardOrder` arrays stay in sync. Passing `undefined` clears a field.
 */
export type CardPatch = Partial<
  Pick<
    Card,
    | 'title'
    | 'memo'
    | 'url'
    | 'location'
    | 'budget'
    | 'defaultDurationMin'
    /** M49 — 장르 칩을 다시 눌러 해제하면 `undefined`가 실려 비워진다. */
    | 'gourmetGenre'
    /** M52b — 드로우 페이지 연결. 「해제」는 `undefined`가 실린다. */
    | 'drawPageId'
  >
>;

/**
 * Fields of a {@link Sheet} that callers may change (flights arrive in M2b).
 *
 * `mapEngine`은 M41에서 더해졌다 — 시트 마법사가 새 시트를 만든 **직후** 한 번
 * 적는 것이 유일한 쓰임이라, 별도의 뮤테이션을 세우지 않고 이 패치에 얹었다.
 */
export type SheetPatch = Partial<Pick<Sheet, 'name' | 'mapEngine'>>;

/** Fields of a {@link Day} that callers may change. */
export type DayPatch = Partial<Pick<Day, 'date' | 'label'>>;

/** Optional day metadata; a day with neither reads as `N일차`. */
export interface NewDayData {
  /** `YYYY-MM-DD`. */
  date?: string;
  label?: string;
}

/** Fields of a {@link TimelineEntry} that callers may change directly. */
export type EntryPatch = Partial<Pick<TimelineEntry, 'note'>>;

/**
 * 새 드로우 요소 (M52a) — 스토어가 채우는 셋(`id`·`updatedAt`·`deletedAt`)만 뺀
 * 요소.
 *
 * 조건부 타입인 이유는 {@link DrawElement}가 유니온이기 때문이다: 그냥
 * `Omit<DrawElement, …>`이면 유니온이 하나의 객체 타입으로 뭉개져서 `type:
 * 'stroke'`인데 `x`를 요구하는 일이 생긴다.
 */
export type NewDrawElement = DrawElement extends infer T
  ? T extends DrawElement
    ? Omit<T, 'id' | 'updatedAt' | 'deletedAt'>
    : never
  : never;

/**
 * 요소에 얹는 패치. `Partial`은 유니온 위에서 분배되므로 각 갈래의 필드만
 * 받는다 — `stroke`에 `emoji`를 실을 수 없다.
 */
export type DrawElementPatch = Partial<DrawElement>;

/**
 * 자금 한 줄에 얹는 패치 (M65). 종류는 바꾸지 않는다. `undefined`를 실으면 그 칸이
 * 비워진다 — 한 번짜리를 매월로 바꾸면 날짜는 저절로 빠진다.
 */
export type FundPatch = Partial<Omit<FundInput, 'kind'>>;

/** Fallback length of a dropped card that carries no `defaultDurationMin`. */
export const DEFAULT_ENTRY_MIN = 60;

/**
 * How many photos one card may hold (M10).
 *
 * Not a storage limit — the blobs are capped at ~500KB each, so a full card is
 * about 6MB — but a *legibility* one: a strip of thumbnails stops being a strip
 * somewhere past a dozen, and a card is an idea, not an album.
 */
export const MAX_PHOTOS_PER_CARD = 12;

/** Name of the sheet auto-created on a trip's first visit to the 일정 tab. */
export const FIRST_SHEET_NAME = '일정 1';

/** Board category the 항공편 마법사 files its generated cards under. */
export const FLIGHT_COLUMN_NAME = '이동수단';

/** Everything needed to create a card; only `title` is required. */
export interface NewCardData {
  title: string;
  memo?: string;
  url?: string;
  location?: GeoPoint;
  budget?: number;
  defaultDurationMin?: number;
  /** 맛집 카드의 장르 (M49) — 맛집 칸의 편집 시트만 이 값을 싣는다. */
  gourmetGenre?: string;
  /** 붙여 둔 드로우 페이지 (M52b) — {@link Card.drawPageId}. */
  drawPageId?: Id;
}

/** One of the columns seeded into every new trip. */
export interface SeedColumn {
  name: string;
  color: string;
  icon: string;
  /** 체크리스트 카테고리로 태어나는가 (M29). 없으면 평범한 칸. */
  todo?: boolean;
  /** 예산을 시트마다 한 번만 세는 칸인가 (M31). 없으면 배치 단위. */
  budgetOnce?: boolean;
  /** 우리가 고른 맛집 칸인가 (M49). 없으면 평범한 칸. */
  gourmet?: boolean;
}

/**
 * Categories every trip starts with. Order matters — it becomes the trip's
 * initial `columnOrder`.
 *
 * 「할일」은 처음부터 체크리스트다 (M29): 환전·유심·예약처럼 이 칸에 들어가는
 * 일은 장소도 시간도 없고, 지도에 찍히지도 시간표에 놓이지도 않는다. 그런 것에
 * 사람이 해줄 수 있는 유일한 일이 「끝냈다」이므로 여섯 번째 칸을 만들지 않고
 * 이미 있던 칸에 그 성질을 준다.
 */
export const SEED_COLUMNS: readonly SeedColumn[] = [
  { name: '이동수단', color: 'sky', icon: '🚗' },
  { name: '할 일', color: 'violet', icon: '📌', todo: true },
  { name: '식사', color: 'amber', icon: '🍽️' },
  // 숙소는 예산을 시트마다 한 번만 센다 (M31): 4박 예약 하나를 네 칸에 걸어도
  // 결제는 한 번이고, 배치 단위로 세면 40만원이 160만원이 된다.
  { name: '숙소', color: 'rose', icon: '🏨', budgetOnce: true },
  { name: '볼거리', color: 'emerald', icon: '🎡' },
  // 「맛집」은 처음부터 우리 목록이다 (M49): 🍽️ 식사가 「이번 여행에서 밥을
  // 언제 먹나」의 칸이라면 이 칸은 「가 보고 싶은 집들」의 칸이고, 카드마다 장르
  // 이모지를 달아 지도에서 켜고 끄며 본다. 맨 뒤에 서는 이유는 앞의 다섯이
  // M0부터 이 순서였기 때문이다 — 새 칸 하나 때문에 사람이 외운 자리가 밀리면
  // 그건 새 기능이 아니라 이사다.
  { name: '맛집', color: 'orange', icon: '🍚', gourmet: true },
];

/* ------------------------------------------------------------------ *
 * Draft helpers — every mutation runs against a copy, never in place
 * ------------------------------------------------------------------ */

/** A mutable copy of the workspace handed to a mutation body. */
type Draft = Workspace;

/** Shallow-clones every collection so React sees new references. */
function draftOf(ws: Workspace): Draft {
  return {
    schemaVersion: ws.schemaVersion,
    trips: { ...ws.trips },
    sheets: { ...ws.sheets },
    columns: { ...ws.columns },
    cards: { ...ws.cards },
    days: { ...ws.days },
    entries: { ...ws.entries },
    tombstones: [...ws.tombstones],
    seenBy: ws.seenBy ? { ...ws.seenBy } : undefined,
    // Cloned only when it exists, so a workspace that never had a 메모 keeps
    // no `memos` key at all — the shape every pre-M21 device already handles.
    memos: ws.memos ? { ...ws.memos } : undefined,
    // 같은 조심 (M52a): 드로우를 쓴 적 없는 워크스페이스에는 키가 아예 없다.
    drawPages: ws.drawPages ? { ...ws.drawPages } : undefined,
  };
}

/* ------------------------------------------------------------------ *
 * 드로우 helpers (M52a)
 * ------------------------------------------------------------------ */

/**
 * 살아 있는 페이지 하나를 꺼낸다 — 지운 페이지는 없는 것으로 친다.
 *
 * 지운 페이지를 계속 편집할 수 있으면 상대 기기에서는 이미 사라진 페이지에
 * 획이 쌓이고, 그 획들은 페이지가 TTL로 걷힐 때 소리 없이 함께 사라진다.
 */
function livePage(draft: Draft, pageId: Id): DrawPage | null {
  const page = draft.drawPages?.[pageId];
  return page && !page.deletedAt ? page : null;
}

/**
 * 페이지의 **껍데기**를 바꾼다 — 제목·배경·삭제 도장. `updatedAt`을 찍는다.
 *
 * 껍데기의 시각이 곧 병합의 판정 기준이다(`sync/merge.mergeDrawPage`): 여기
 * 찍힌 시각이 상대의 제목·배경과 겨룬다.
 */
function putPageShell(draft: Draft, page: DrawPage, now: Millis): DrawPage {
  const next: DrawPage = { ...page, updatedAt: now };
  draft.drawPages = { ...(draft.drawPages ?? {}), [page.id]: next };
  return next;
}

/**
 * 페이지의 **속**을 바꾼다 — 요소 하나의 추가·수정·삭제. `updatedAt`은 **그대로**.
 *
 * M52a는 여기서도 껍데기의 시각을 찍었고, 그것이 「이름 변경이 상대의 획 하나에
 * 덮인다」의 원인이었다(M52a-fix ①): 껍데기 LWW는 제목·배경·`elementOrder`를
 * 통째로 고르는데, 획 하나가 그 도장을 갱신해 버리면 늦게 그린 쪽의 **옛 제목**이
 * 이긴다. 요소는 요소끼리 갈리므로(요소 단위 LWW) 껍데기 시각이 필요 없다.
 *
 * 목록의 「수정 시각」은 이제 `draw/pages.pageTouchedAt`이 껍데기와 요소의
 * 최댓값으로 계산한다 — 화면이 잃는 것은 없다.
 */
function putPageBody(draft: Draft, page: DrawPage): DrawPage {
  draft.drawPages = { ...(draft.drawPages ?? {}), [page.id]: page };
  return page;
}

/* ------------------------------------------------------------------ *
 * 자금 helpers (M65)
 * ------------------------------------------------------------------ */

/** 항목 하나를 여행에 넣는다. `trip.updatedAt`은 그대로 ({@link Trip.funds}). */
function putFund(draft: Draft, tripId: Id, entry: FundEntry): void {
  const trip = draft.trips[tripId];
  draft.trips[tripId] = { ...trip, funds: { ...trip.funds, [entry.id]: entry } };
}

/** 시계가 늦은 폰의 수정이 자기가 고친 것보다 옛것이 되어 지지 않게 한다. */
const stampAfter = (previous: Millis, now: Millis): Millis => Math.max(now, previous + 1);

const fundsFull = (trip: Trip): boolean => liveFunds(trip).length >= MAX_FUNDS_PER_TRIP;

/**
 * `{ by: 'song' }`, or nothing at all when no profile has been picked (M13).
 *
 * Spread into the literal rather than assigned, so a device that never chose a
 * profile writes a comment with **no** `by` key — exactly the shape everything
 * written before M13 has, which is the one shape the whole app already handles.
 */
function authorStamp(): { by: string } | Record<string, never> {
  const id = getActiveProfileId();
  return id ? { by: id } : {};
}

/**
 * Replaces `map[id]` with a patched copy and stamps `updatedAt`.
 * Returns the new entity, or `null` when the id is unknown.
 */
function touch<T extends { updatedAt: Millis }>(
  map: Record<Id, T>,
  id: Id,
  patch: Partial<T>,
  now: Millis,
): T | null {
  const current = map[id];
  if (!current) return null;
  const next = { ...current, ...patch, updatedAt: now } as T;
  map[id] = next;
  return next;
}

/** Records a deletion so a later sync merge does not resurrect the entity. */
function bury(draft: Draft, entity: Tombstone['entity'], id: Id, now: Millis): void {
  draft.tombstones.push({ id, entity, deletedAt: now });
}

/** Clamps an insertion index into `[0, length]`. */
const clampIndex = (index: number, length: number): number => {
  if (!Number.isFinite(index)) return length;
  return Math.min(Math.max(Math.trunc(index), 0), length);
};

/** Deletes every entry that points at `cardId`, leaving tombstones behind. */
function removeEntriesForCard(draft: Draft, cardId: Id, now: Millis): void {
  for (const entry of Object.values(draft.entries)) {
    if (entry.cardId !== cardId) continue;
    delete draft.entries[entry.id];
    bury(draft, 'entry', entry.id, now);
  }
}

/** Deletes a day plus its entries. The caller fixes up `sheet.dayOrder`. */
function removeDay(draft: Draft, dayId: Id, now: Millis): void {
  delete draft.days[dayId];
  bury(draft, 'day', dayId, now);
  for (const entry of Object.values(draft.entries)) {
    if (entry.dayId !== dayId) continue;
    delete draft.entries[entry.id];
    bury(draft, 'entry', entry.id, now);
  }
}

/* ------------------------------------------------------------------ *
 * 항공편 마법사 helpers (M2b)
 *
 * The wizard owns two cards per sheet, and `models.ts` is frozen — there is no
 * `outboundCardId` to hold onto. So the link is the **card title prefix**
 * (`✈️`) plus "this card has an entry in this sheet".
 *
 * 고칠 때는 세 걸음이다 (M65): 시트의 ✈️ 배치를 들어내고
 * ({@link liftFlightPlacements}), 같은 방향의 카드와 배치를 고쳐 다시 놓고
 * ({@link syncFlightPlacements}), 남은 것을 치운다
 * ({@link clearFlightPlacements}). 전에는 카드를 지우고 새로 만들어서, 시각만
 * 고쳐도 항공권 지출과 메모가 사라졌다.
 * ------------------------------------------------------------------ */

/** The trip's 이동수단 column, falling back to its first surviving column. */
function flightColumnId(draft: Draft, trip: Trip): Id | null {
  const columns = trip.columnOrder
    .map((columnId) => draft.columns[columnId])
    .filter((column): column is BoardColumn => Boolean(column));
  const named = columns.find((column) => column.name.trim() === FLIGHT_COLUMN_NAME);
  return named?.id ?? columns[0]?.id ?? null;
}

/** Creates a day record. The caller owns the sheet's `dayOrder`. */
function newDay(draft: Draft, sheet: Sheet, data: NewDayData, now: Millis): Id {
  const dayId = newId();
  draft.days[dayId] = {
    id: dayId,
    tripId: sheet.tripId,
    sheetId: sheet.id,
    date: data.date,
    label: data.label,
    createdAt: now,
    updatedAt: now,
  };
  return dayId;
}

/**
 * Places a flight without the public guards — both ends are ours already.
 * `lifted`가 있으면 그 배치를 고쳐 쓴다: 배치에 적은 메모(M39)가 따라온다.
 */
function placeFlight(
  draft: Draft,
  cardId: Id,
  dayId: Id,
  piece: LegPlacement,
  lifted: TimelineEntry | undefined,
  now: Millis,
): void {
  const span = clampEntry(snapMin(piece.startMin), piece.durationMin);
  const entryId = lifted?.id ?? newId();
  draft.entries[entryId] = {
    createdAt: now,
    ...lifted,
    id: entryId,
    tripId: draft.cards[cardId].tripId,
    cardId,
    dayId,
    startMin: span.startMin,
    durationMin: span.durationMin,
    updatedAt: now,
  };
}

/** The legs a sheet carries, 출발편 first. */
const sheetLegs = (sheet: Sheet): { leg: FlightLeg; kind: LegKind }[] => [
  ...(sheet.outboundFlight ? [{ leg: sheet.outboundFlight, kind: 'outbound' as const }] : []),
  ...(sheet.inboundFlight ? [{ leg: sheet.inboundFlight, kind: 'inbound' as const }] : []),
];

/** 그 날짜를 든 첫 일자. */
const dayOnDate = (draft: Draft, sheet: Sheet, date: string): Id | undefined =>
  sheet.dayOrder.find((dayId) => draft.days[dayId]?.date === date);

/** The day a leg leaves on — first/last day of the sheet as a fallback. */
const departureDayId = (
  draft: Draft,
  sheet: Sheet,
  date: string,
  kind: LegKind,
): Id | undefined =>
  dayOnDate(draft, sheet, date) ??
  (kind === 'outbound' ? sheet.dayOrder[0] : sheet.dayOrder.at(-1));

/** Whether a card has an entry on any sheet at all. */
const isPlaced = (draft: Draft, cardId: Id): boolean =>
  Object.values(draft.entries).some((entry) => entry.cardId === cardId);

/** 시트에서 들어낸 ✈️ 카드 하나와 그 배치들(이른 것부터). */
interface LiftedFlight {
  cardId: Id;
  entries: TimelineEntry[];
  /** 어느 편의 카드였나, 그때 마법사가 붙였을 제목과 함께. 알 수 없으면 없다. */
  leg?: { kind: LegKind; title: string };
}

/**
 * 시트의 ✈️ 배치를 모두 들어내고, 카드마다 어느 편인지 가린다 (M65).
 *
 * 제목이 그 편의 것인 카드가 먼저다. 제목을 고친 카드는 그 편이 떠나던 날에
 * 놓여 있을 때만 그 편으로 본다. 둘 다 여럿이면 출발 시각에 가까운 쪽이다.
 *
 * 톰스톤은 아직 쓰지 않는다 — 다시 놓일 배치까지 지웠다고 적으면 안 된다.
 */
function liftFlightPlacements(draft: Draft, sheet: Sheet): LiftedFlight[] {
  const dayIndex = new Map(sheet.dayOrder.map((dayId, index) => [dayId, index]));
  const minuteOf = (dayId: Id, startMin: number): number =>
    (dayIndex.get(dayId) ?? 0) * DAY_MIN + startMin;

  const byCard = new Map<Id, LiftedFlight>();
  for (const entry of Object.values(draft.entries)) {
    if (draft.days[entry.dayId]?.sheetId !== sheet.id) continue;
    if (!draft.cards[entry.cardId]?.title.startsWith(FLIGHT_CARD_PREFIX)) continue;
    delete draft.entries[entry.id];
    const flight = byCard.get(entry.cardId);
    if (flight) flight.entries.push(entry);
    else byCard.set(entry.cardId, { cardId: entry.cardId, entries: [entry] });
  }

  const flights = [...byCard.values()];
  for (const { entries } of flights) {
    entries.sort((a, b) => minuteOf(a.dayId, a.startMin) - minuteOf(b.dayId, b.startMin));
  }

  const guesses = sheetLegs(sheet).flatMap(({ leg, kind }) => {
    const [departure] = legPlacements(leg);
    const dayId = departureDayId(draft, sheet, departure.date, kind);
    if (!dayId) return [];
    const title = flightCardTitle(leg, kind);
    return flights
      .map((flight) => {
        const [first] = flight.entries;
        return {
          flight,
          leg: { kind, title },
          titled: draft.cards[flight.cardId].title === title,
          sameDay: first.dayId === dayId,
          gap: Math.abs(minuteOf(first.dayId, first.startMin) - minuteOf(dayId, departure.startMin)),
        };
      })
      .filter((guess) => guess.titled || guess.sameDay);
  });
  guesses.sort((a, b) => Number(b.titled) - Number(a.titled) || a.gap - b.gap);

  const claimed = new Set<LegKind>();
  for (const { flight, leg } of guesses) {
    if (flight.leg || claimed.has(leg.kind)) continue;
    flight.leg = leg;
    claimed.add(leg.kind);
  }
  return flights;
}

/** 마법사가 적지 않는 칸이 하나라도 찼나 — 사람이 적은 것이 있는 카드다. */
const hasUserContent = (card: Card): boolean =>
  card.budget !== undefined ||
  Boolean(
    card.memo ||
      card.url ||
      card.location ||
      card.drawPageId ||
      card.expenses?.length ||
      card.comments?.length ||
      card.photos?.length,
  );

/**
 * Buries what {@link syncFlightPlacements} did not put back: leftover entries,
 * and every flight card they leave with nothing scheduled anywhere.
 *
 * 돈·메모·코멘트·사진이 있는 카드는 지우지 않는다 (M65). 편도로 바꿔도 이미 산
 * 귀국편의 지출은 남아야 하고, 그 카드는 미배치로 보드에 선다.
 */
function clearFlightPlacements(draft: Draft, lifted: readonly LiftedFlight[], now: Millis): void {
  for (const { cardId, entries } of lifted) {
    for (const entry of entries) {
      if (!draft.entries[entry.id]) bury(draft, 'entry', entry.id, now);
    }
    // A flight card the user also placed on another sheet stays put.
    if (isPlaced(draft, cardId)) continue;
    const card = draft.cards[cardId];
    if (hasUserContent(card)) continue;
    delete draft.cards[cardId];
    bury(draft, 'card', cardId, now);
    const column = draft.columns[card.columnId];
    if (column) {
      draft.columns[card.columnId] = {
        ...column,
        cardOrder: column.cardOrder.filter((id) => id !== cardId),
        updatedAt: now,
      };
    }
  }
}

/**
 * Schedules one ✈️ card per leg the sheet carries, on the day matching the
 * leg's date (first/last day as a fallback), starting at `depTime` and lasting
 * as long as the leg is in the air. A leg with nowhere to land — a dateless
 * sheet with no days — is skipped, card and all.
 *
 * 같은 방향으로 들어낸 카드가 있으면 그 카드를 고쳐 쓴다 (M65). 다른 시트에도
 * 놓인 카드만은 예외다: 고치면 저쪽 시트의 항공편까지 바뀌므로 새로 만든다.
 *
 * A 심야 leg gets **two** entries for that one card (B10): the tail of its
 * departure day and the head of the day it lands on — see {@link legPlacements}.
 * The second entry only appears when the sheet actually holds the arrival day;
 * otherwise the leg keeps its tail and nothing is invented.
 */
function syncFlightPlacements(
  draft: Draft,
  sheetId: Id,
  now: Millis,
  lifted: readonly LiftedFlight[] = [],
): void {
  const sheet = draft.sheets[sheetId];
  if (!sheet) return;
  const trip = draft.trips[sheet.tripId];
  if (!trip) return;

  for (const { leg, kind } of sheetLegs(sheet)) {
    const [departure, arrival] = legPlacements(leg);
    const dayId = departureDayId(draft, sheet, departure.date, kind);
    if (!dayId) continue;

    const old = lifted.find((flight) => flight.leg?.kind === kind);
    const title = flightCardTitle(leg, kind);
    // The card still states the whole flight, however many days it touches.
    const defaultDurationMin = legDurationMin(leg);

    let cardId: Id;
    if (old && !isPlaced(draft, old.cardId)) {
      cardId = old.cardId;
      const card = draft.cards[cardId];
      // 시각만 고쳤으면 사람이 고쳐 둔 제목을 되돌리지 않는다.
      const nextTitle = old.leg?.title === title ? card.title : title;
      // 그대로인 카드는 건드리지 않는다: 카드는 통째로 LWW라, 헛도장이 상대가
      // 방금 적은 지출을 이긴다.
      if (nextTitle !== card.title || defaultDurationMin !== card.defaultDurationMin) {
        touch<Card>(draft.cards, cardId, { title: nextTitle, defaultDurationMin }, now);
      }
    } else {
      const columnId = flightColumnId(draft, trip);
      if (!columnId) continue;
      cardId = newId();
      draft.cards[cardId] = {
        id: cardId,
        tripId: trip.id,
        columnId,
        title,
        defaultDurationMin,
        createdAt: now,
        updatedAt: now,
      };
      const column = draft.columns[columnId];
      draft.columns[columnId] = {
        ...column,
        cardOrder: [...column.cardOrder, cardId],
        updatedAt: now,
      };
    }

    placeFlight(draft, cardId, dayId, departure, old?.entries[0], now);

    const arrivalDayId = arrival && dayOnDate(draft, sheet, arrival.date);
    if (arrivalDayId) placeFlight(draft, cardId, arrivalDayId, arrival, old?.entries[1], now);
  }
}

/* ------------------------------------------------------------------ *
 * Store
 * ------------------------------------------------------------------ */

export interface WorkspaceState {
  /** The single persisted blob of app data. */
  workspace: Workspace;
  /** True when there are local changes not yet pushed to a remote (M4). */
  dirty: boolean;
  /** False until IndexedDB rehydration has finished. Not persisted. */
  hydrated: boolean;

  /**
   * Generic escape hatch: applies `fn` to a shallow copy of the workspace and
   * marks the store dirty. Prefer the named mutations below — they also stamp
   * `updatedAt` and write tombstones.
   */
  mutate: (fn: (ws: Workspace) => void) => void;
  /** Replace the whole workspace (import / sync merge result). */
  replaceWorkspace: (ws: Workspace) => void;
  setDirty: (dirty: boolean) => void;

  /**
   * Records that `profileId` has the app open right now (M13) — this is the
   * "누가 봤는지" the other person reads in 설정.
   *
   * Unconditional: it stamps every time it is called, and makes the workspace
   * dirty every time. **The caller owns the throttle** (see
   * `profile.SEEN_THROTTLE_MS`) — a mutation that quietly decided not to
   * mutate would be the surprising one, and the store has no business deciding
   * how often "opening the app" is worth telling the other person about.
   *
   * No-op for a blank id. An unknown id is *not* rejected: this map is keyed by
   * profile id, and the model layer does not know what those are.
   */
  markSeen: (profileId: string) => void;

  /**
   * Records that a person has read up to `at` (M24) — the 안 읽음 배지의 반대편.
   *
   * Shares {@link Workspace.seenBy} with {@link markSeen} through namespaced
   * keys (`memo:<tripId>:<profileId>`, `card:<cardId>:<profileId>` — see
   * `read/readState`), so person-level read state rides the existing per-key
   * greatest-wins merge with no schema change at all.
   *
   * **Only ever advances.** An unread badge is watched by an effect that fires
   * on every render of the thread; a mutation that re-stamped the same value
   * would make the workspace dirty — and bounce a pointless push off the
   * server — every time a message arrived. So a stamp that is not newer than
   * the one already there changes nothing.
   *
   * No-op for a blank key or a non-positive `at`. Unlike {@link markSeen} the
   * caller owns nothing: the guard *is* the throttle.
   */
  markRead: (key: string, at: Millis) => void;

  /** Creates a trip plus the five seeded columns. Returns the new trip id. */
  addTrip: (title: string, currency?: string) => Id;
  /** Renames / re-currencies a trip. No-op for an unknown id. */
  updateTrip: (id: Id, patch: TripPatch) => void;
  /**
   * Deletes a trip and every sheet, column, card, day and timeline entry that
   * belongs to it. Every removed entity gets a tombstone.
   */
  deleteTrip: (id: Id) => void;

  /** Appends a column to the trip's `columnOrder`. Returns its id, or `null`. */
  addColumn: (tripId: Id, name: string, color: string, icon: string) => Id | null;
  /** Renames / recolors a column. No-op for an unknown id. */
  updateColumn: (id: Id, patch: ColumnPatch) => void;
  /**
   * 이 칸을 체크리스트 카테고리로 켜거나 끈다 (M29).
   *
   * `updateColumn`의 patch에 얹지 않고 따로 둔 이유는 저장하는 값이 다르기
   * 때문이다: 끄기는 필드를 *지우는* 것이 아니라 **명시적 `false`를 남기는**
   * 것이고 (그래야 이름이 「할일」인 칸에 자동 이행이 다시 손대지 못한다),
   * `ColumnPatch`의 `undefined`는 어느 필드에서든 「비운다」는 뜻이라 그 구분을
   * 실을 수 없다. No-op for an unknown id.
   */
  setColumnTodo: (id: Id, todo: boolean) => void;
  /**
   * 이 칸의 예산을 시트마다 한 번만 세도록 켜거나 끈다 (M31).
   *
   * {@link setColumnTodo}와 같은 이유로 `updateColumn` 바깥에 있다: 끄기가
   * 필드를 지우는 것이 아니라 **명시적 `false`를 남기는** 것이어야 이름이
   * 「숙소」인 칸에 자동 이행이 다시 손대지 않는다. No-op for an unknown id.
   */
  setColumnBudgetOnce: (id: Id, budgetOnce: boolean) => void;
  /**
   * 이 칸을 「우리 맛집」 칸으로 켜거나 끈다 (M49).
   *
   * {@link setColumnTodo}·{@link setColumnBudgetOnce}와 **같은 이유로** 여기
   * 있다: 끄기가 필드를 지우는 것이 아니라 **명시적 `false`를 남기는** 것이어야
   * 상설 칸의 자동 이행(`board/gourmetColumn.ts`)이 그 칸을, 그리고 그 여행을
   * 다시 건드리지 않는다. No-op for an unknown id.
   */
  setColumnGourmet: (id: Id, gourmet: boolean) => void;
  /**
   * Deletes a column, moving its cards to the trip's first remaining column.
   * Returns `false` (and changes nothing) when the column is unknown or is the
   * trip's last one — a board always keeps at least one category.
   */
  deleteColumn: (id: Id) => boolean;

  /** Appends a card to a column. Returns its id, or `null` when invalid. */
  addCard: (tripId: Id, columnId: Id, data: NewCardData) => Id | null;
  /** Patches a card. Passing `undefined` for an optional field clears it. */
  updateCard: (id: Id, patch: CardPatch) => void;
  /** Deletes a card and cascade-deletes its timeline entries (+ tombstones). */
  deleteCard: (id: Id) => void;
  /**
   * 할 일 체크를 켜고 끈다 (M29) — 보드의 체크박스와 「할 일」 시트가 같이 쓴다.
   *
   * 켜면 `doneAt`에 지금 시각이 박히고, 끄면 그 **필드가 사라진다**: 값을
   * `undefined`로 두는 것이 아니라 키째로 없앤 카드를 다시 지어 넣는다
   * (`removeMemoMessage`와 같은 손질). 그래야 동기화로 건너가는 모양이 M29
   * 이전 카드와 완전히 같다.
   *
   * 칸이 체크리스트인지는 **묻지 않는다**. 그건 화면이 체크박스를 그릴지 말지의
   * 규칙이지 데이터의 규칙이 아니고, 카드를 다른 칸으로 옮겼다고 끝낸 일이
   * 안 끝난 일이 되지는 않는다. No-op for an unknown id.
   */
  toggleCardDone: (id: Id) => void;
  /**
   * Reorders a card inside its column or moves it to another column of the
   * same trip. `toIndex` is the position in the destination `cardOrder`
   * *after* the card has been taken out of its source column; out-of-range
   * values are clamped.
   */
  moveCard: (cardId: Id, toColumnId: Id, toIndex: number) => void;

  /* --- 지출 / 코멘트 — M6 --------------------------------------------- */

  /**
   * Appends an expense to a card. Returns its id, or `null` for an unknown
   * card or a non-finite amount. `by`는 낸 사람이고, 없으면 적는 사람이다. 금액과
   * 내용은 고치지 않는다 — 지우고 다시 적는 것으로 충분하다.
   */
  addExpense: (cardId: Id, amount: number, label?: string, by?: string) => Id | null;
  /** 낸 사람을 바꾼다 (M66). 모르는 카드나 지출이면 아무 일도 없다. */
  setExpensePayer: (cardId: Id, expenseId: Id, by: string) => void;
  /** Drops one expense. No-op when the card or the expense is unknown. */
  removeExpense: (cardId: Id, expenseId: Id) => void;
  /** Appends a comment. Returns its id, or `null` for blank text. */
  addComment: (cardId: Id, text: string) => Id | null;
  /** Drops one comment. No-op when the card or the comment is unknown. */
  removeComment: (cardId: Id, commentId: Id) => void;

  /* --- 사진 — M10 ------------------------------------------------------ */

  /**
   * Records a photo that has **already been written** to the blob store.
   *
   * The caller owns the id precisely because of that ordering: the bytes go in
   * first, under an id it generated, and only a successful write earns a place
   * in the workspace. Metadata therefore never points at pixels that are not
   * there (the reverse — a blob with no metadata — is harmless and is what the
   * GC sweeps up).
   *
   * Returns the id it was given, or `null` when the card is unknown, the
   * dimensions are not positive finite numbers, or the card is already holding
   * {@link MAX_PHOTOS_PER_CARD}.
   */
  addPhoto: (cardId: Id, meta: { id: Id; w: number; h: number; bytes: number }) => Id | null;
  /**
   * Drops one photo's metadata. No-op when the card or the photo is unknown.
   *
   * Deliberately does **not** delete the blob: a card delete is undoable for
   * 10초 and would hand these ids straight back. `photoGc` sweeps the bytes
   * later, once nothing has referenced them for a grace period.
   */
  removePhoto: (cardId: Id, photoId: Id) => void;

  /* --- 자금 — M65 ------------------------------------------------------ */

  /**
   * 여행에 자금 한 줄을 적는다. 값은 `stats/funds`의 `cleanFund`가 다듬는다.
   *
   * 모르는 여행, 저장할 수 없는 값, 또는 이미 {@link MAX_FUNDS_PER_TRIP}개면
   * `null`이다. 어느 자금 뮤테이션도 `trip.updatedAt`을 밀지 않는다.
   */
  addFund: (tripId: Id, input: FundInput) => Id | null;
  /** 항목을 고친다. 없거나 지운 항목, 저장할 수 없는 값이면 `false`. */
  updateFund: (tripId: Id, fundId: Id, patch: FundPatch) => boolean;
  /**
   * 매월 항목을 **이번 달부터** 바꾼다: 지금 것을 지난달로 닫고, `patch`를 얹은 새
   * 항목을 이번 달부터 시작한다. 지난달까지 쌓인 금액은 그대로다.
   *
   * 지난달까지 쌓인 것이 없으면 나눌 것도 없으므로 그 항목을 그냥 고친다. 나눌
   * 때는 `patch.monthly.from`을 쓰지 않는다. 앞으로를 맡은 항목의 id를 돌려준다.
   */
  changeFundFromThisMonth: (tripId: Id, fundId: Id, patch: FundPatch) => Id | null;
  /** `deletedAt` 도장을 찍는다. 되돌리기는 {@link restoreFund}. */
  removeFund: (tripId: Id, fundId: Id) => void;
  /**
   * 지운 항목을 되살린다. 스냅샷이 아니라 이 줄만 되돌리므로 그 사이에 상대가 적은
   * 것이 남는다. 상한은 보지 않는다 — 되돌리기가 말없이 실패하면 안 된다.
   */
  restoreFund: (tripId: Id, fundId: Id) => void;

  /* --- 메모 — M21 ------------------------------------------------------ */

  /**
   * Appends one message to a trip's 메모 thread.
   *
   * Photos arrive the same way {@link addPhoto}'s do — the caller has already
   * written the bytes under those ids, so metadata never points at pixels that
   * are not there. Text is trimmed; a message with neither text nor photos is
   * not a message, and neither is one addressed to a trip that is gone.
   *
   * Returns the new message id, or `null` in either of those cases.
   */
  addMemoMessage: (
    tripId: Id,
    input: { text?: string; photos?: CardPhoto[] },
  ) => Id | null;
  /**
   * Soft-deletes one message: strips its text and photos, stamps `removedAt`,
   * and bumps `updatedAt` so the *edit* rides the ordinary entity LWW.
   *
   * Not a tombstone — see {@link MemoMessage.removedAt}. Stripping the photo
   * ids is what hands those bytes to the GC (and, behind it, to the server
   * delete), so a deleted photo message really does stop costing storage.
   *
   * Authorship is not checked here. Only the UI offers the affordance, and
   * only on one's own messages — the same trust model as every other mutation
   * in this store, which has exactly two users and no permission system.
   *
   * No-op for an unknown id, and for a message that is already removed.
   */
  removeMemoMessage: (id: Id) => void;

  /* --- 드로우 — M52a --------------------------------------------------- */

  /**
   * 여행에 빈 페이지를 하나 더한다. 제목을 주지 않으면 「페이지 N」.
   *
   * 여행의 {@link Trip.drawPageOrder} 끝에 붙는다 — 그 배열이 없던 여행에서는
   * 이때 처음 생긴다(그 전까지는 키가 아예 없다는 것이 M52a 이전 데이터와
   * 같은 모양이라는 뜻이다).
   */
  addDrawPage: (tripId: Id, title?: string) => Id | null;
  /**
   * 제목만 바꾼다. 빈 이름은 받지 않고(기존 이름을 지킨다), 긴 이름은
   * {@link DRAW_TITLE_MAX}에서 잘린다.
   */
  renameDrawPage: (id: Id, title: string) => void;
  /**
   * 배경 사진을 걸거나(`{photoId, opacity}`) 뗀다(`undefined`) — M52b.
   *
   * 바이트는 여기 없다: 사진은 카드 사진과 **완전히 같은 길**로 들어온다
   * (`utils/photos.preparePhoto` → `stores/photoBlobs` → `sync/photoSync`). 이
   * 필드는 그 id 하나를 들 뿐이고, 그래서 복제한 페이지가 같은 사진을 공유해도
   * 안전하다(블롭은 불변이다).
   *
   * 제목과 **같은 층**이다 — 껍데기 LWW로 갈리므로 상대의 획이 덮지 못한다.
   */
  setDrawPageBackground: (
    id: Id,
    background: { photoId: Id; opacity?: number } | undefined,
  ) => void;
  /**
   * 종이 무늬를 고른다 (M53-2) — 모눈·점·무지.
   *
   * 제목·배경과 **같은 층**의 껍데기다(`putPageShell`): 종이는 페이지의 성질이지
   * 그 위에 그린 것이 아니다. `'plain'`은 필드를 **지운다** — 없는 것이 곧 무지라
   * 이 앱을 모르던 워크스페이스와 같은 모양으로 남는다.
   */
  setDrawPagePaper: (id: Id, paper: 'plain' | 'grid' | 'dot') => void;
  /**
   * 페이지 하나를 통째로 베낀다 — 요소마다 **새 id**를 받고 순서는 그대로다.
   *
   * 사본이 원본의 요소 id를 그대로 쓰면 두 페이지가 같은 요소를 가리키게 되고,
   * 한쪽에서 지운 획이 다른 쪽에서도 사라진다(요소 id는 워크스페이스 전체에서
   * 유일해야 한다는 규칙이 아니라, 병합이 id로 요소를 겹치기 때문이다).
   *
   * 지운 요소는 베끼지 않는다 — 사본은 화면에 보이는 것의 사본이다.
   */
  duplicateDrawPage: (id: Id) => Id | null;
  /**
   * 페이지를 지운다 — 톰스톤이 아니라 `deletedAt` 도장이다
   * ({@link DrawPage.deletedAt}). 실행취소는 `deleteWithUndo`의 스냅샷이 맡는다.
   */
  deleteDrawPage: (id: Id) => void;
  /** 여행 안에서 페이지를 `delta`칸 옮긴다(-1 = 앞으로). 범위를 넘으면 no-op. */
  moveDrawPage: (id: Id, delta: number) => void;

  /**
   * 페이지에 요소 하나를 더한다. 반환값은 새 요소의 id.
   *
   * 획은 **pointerup에서 딱 한 번** 이 함수를 부른다 — 그리는 동안 스토어를
   * 건드리면 워크스페이스가 초당 수십 번 직렬화되고, 폴링으로 들어온 상대의
   * 획과 내 진행 중인 획이 서로를 밀어낸다.
   */
  addDrawElement: (pageId: Id, element: NewDrawElement) => Id | null;
  /**
   * 요소를 **있는 그대로** 되돌려 놓는다 — 실행취소/다시실행 전용.
   *
   * `addDrawElement`와 다른 점은 id를 이미 알고 있다는 것뿐이다. 되살린 요소는
   * 원래 있던 층(`elementOrder`의 자기 자리)으로 돌아간다.
   */
  putDrawElement: (pageId: Id, element: DrawElement) => void;
  /** 요소 하나를 고친다(이동·글자 수정 등). 없는 요소면 no-op. */
  updateDrawElement: (pageId: Id, elementId: Id, patch: DrawElementPatch) => void;
  /** 요소 하나를 지운다 — 페이지와 같은 `deletedAt` 도장. */
  deleteDrawElement: (pageId: Id, elementId: Id) => void;
  /**
   * 겹침 순서를 통째로 갈아 끼운다 (M53-1) — 「맨 앞으로」·「한 칸 뒤로」.
   *
   * 껍데기의 시각은 **찍지 않는다**(`putPageBody`): `elementOrder`가 껍데기 필드이긴
   * 하지만, 그 도장을 찍으면 겹침 하나 바꾼 것이 상대의 이름 변경을 덮는다
   * (M52a-fix ①이 획 하나에서 겪은 그 일).
   *
   * **동시 편집에서는 늦게 저장한 쪽이 이긴다.** 병합의 순서 재조정
   * (`sync/merge.mergeSequences`)은 두 배열의 **상대 순서**를 이어 붙일 뿐이라
   * 재배열을 확정적으로 보존하지 않는다 — 둘이 같은 순간 같은 페이지에서 층을
   * 바꾸면 한쪽의 재배열이 남는다. 요소는 하나도 잃지 않는다(모르는 id는 뒤에
   * 붙는다).
   */
  setDrawElementOrder: (pageId: Id, order: readonly Id[]) => void;

  /* --- 일정 (timeline) — M2a ------------------------------------------ */

  /** Appends a sheet to the trip's `sheetOrder`. Returns its id, or `null`. */
  addSheet: (tripId: Id, name: string) => Id | null;
  /** Renames a sheet. No-op for an unknown id. */
  updateSheet: (id: Id, patch: SheetPatch) => void;
  /** Deletes a sheet plus every day and entry inside it (+ tombstones). */
  deleteSheet: (id: Id) => void;
  /**
   * 시트를 통째로 복제해 형제로 세운다 (M40) — 시나리오 비교의 출발점.
   *
   * 사본이 가져가는 것: 일자 전부(새 id, **같은 날짜·라벨**), 그 일자 위의 배치
   * 전부(새 id, 새 dayId, 같은 `cardId`·`startMin`·`durationMin`·`note`), 그리고
   * 시트가 들고 있던 항공편 두 짝. 이름은 {@link copySheetName}이 고른다.
   *
   * 사본이 **가져가지 않는** 것: 카드와 칸. 둘 다 여행 것이지 시트 것이 아니고,
   * 「같은 카드를 다르게 배치한 두 안을 나란히 놓고 고른다」가 이 기능의 전부다.
   * 카드까지 복사하면 보드가 두 배가 되고, 한쪽에서 고친 예산이 다른 쪽에 반영
   * 되지 않아 비교 자체가 거짓말이 된다.
   *
   * **항공편 카드도 공유한다** — 사본의 ✈️ 배치는 원본과 *같은* 카드를 가리킨다.
   * 마법사가 시트마다 카드를 새로 만들기는 하지만(위 항공편 헬퍼), 그 카드도
   * 결국 보드에 서는 여행 데이터다. 공유해도 두 동작이 다 성립한다:
   * `updateSheetFlights`의 `clearFlightPlacements`는 「어디에도 배치가 남지 않은」
   * 카드만 지우므로 한쪽 시트의 항공편을 고쳐도 다른 쪽 카드는 살아남고,
   * `deleteSheet`는 원래 카드를 건드리지 않는다. 반대로 카드까지 복제하면 보드
   * 이동수단 칸에 똑같은 「✈️ ICN→KIX OZ112」가 두 장 서서, 사람이 어느 쪽이
   * 어느 시트 것인지 알 방법이 없어진다.
   *
   * 새 시트 id를 돌려준다. 모르는 id·주인 없는 시트면 `null`.
   *
   * `engine`(M41)은 사본이 어느 지도로 그려질지다. **주지 않으면 원본에 적힌
   * 값을 그대로 이어받는다** — 구글 키가 없는 기기는 물을 수 없으므로 인자 없이
   * 부른다. 고르면 `'osm'`만 필드로 남고, 구글은 기본이라 적지 않는다.
   */
  duplicateSheet: (sheetId: Id, engine?: MapEngine) => Id | null;

  /* --- 시트 마법사 — M2b -------------------------------------------- */

  /**
   * Creates a sheet with its days already laid out, plus one ✈️ card + entry
   * per flight leg.
   *
   * The day range comes from {@link planSheetDays}: `outbound.date` through the
   * inbound leg's arrival date (its `date`, +1 when `arrNextDay`), or
   * `dayCount` days from the departure when there is no return leg, or
   * `dayCount` **dateless** days when there are no flights at all. A day carries
   * its `date` and nothing else — `N일차` is derived from its position at render
   * time, never stored (B12).
   *
   * The generated cards go into the trip's `이동수단` column (its first column
   * if there is none) and are titled `✈️ ICN→KIX OZ112`, falling back to
   * `✈️ 출발편` / `✈️ 귀국편`. Each entry starts at the leg's `depTime` and
   * lasts as long as the leg is in the air; a 심야 leg is **split** across the
   * two days it touches rather than clamped into a stub (B10).
   *
   * Returns the new sheet's id, or `null` for an unknown trip.
   */
  createSheetFromFlights: (
    tripId: Id,
    name: string,
    opts?: SheetFlightOpts,
  ) => { sheetId: Id } | null;

  /**
   * Re-plans an existing sheet's flights and day range.
   *
   * Days are re-dated **in place**, so an existing day keeps its entries and
   * simply shifts by the delta between the old and the new start date. A
   * shorter range removes the days that fall off the end — their entries are
   * deleted (and tombstoned), which returns those cards to 미배치; a longer one
   * appends fresh days. 같은 방향의 ✈️ 카드는 고쳐 쓰므로 그 카드의 지출·예산·
   * 메모·코멘트·사진이 남는다 (M65, see the 항공편 마법사 helpers above).
   * Passing neither leg clears the flights and leaves the days untouched; a
   * card with something written on it stays on the board. No-op for an unknown
   * sheet.
   */
  updateSheetFlights: (sheetId: Id, opts: SheetFlightOpts) => void;

  /** Appends a day to the sheet's `dayOrder`. Returns its id, or `null`. */
  addDay: (sheetId: Id, opts?: NewDayData) => Id | null;
  /** Patches a day's date/label. Passing `undefined` clears the field. */
  updateDay: (id: Id, patch: DayPatch) => void;
  /** Deletes a day and cascade-deletes its entries (+ tombstones). */
  deleteDay: (id: Id) => void;

  /**
   * Places a card on a day. `startMin` is snapped to the 15-minute grid and
   * the result is clamped inside `0…1440` — an entry that would run past
   * midnight is shortened, never moved. `durationMin` defaults to the card's
   * `defaultDurationMin`, then to {@link DEFAULT_ENTRY_MIN}.
   *
   * Returns the new entry id, or `null` when the card/day are unknown or
   * belong to different trips.
   */
  scheduleCard: (cardId: Id, dayId: Id, startMin: number, durationMin?: number) => Id | null;
  /** Moves an entry to `dayId` at a snapped, clamped `startMin`. */
  moveEntry: (entryId: Id, dayId: Id, startMin: number) => void;
  /** Changes an entry's length (min 15 minutes, never past midnight). */
  resizeEntry: (entryId: Id, durationMin: number) => void;
  /** Patches an entry's note. */
  updateEntry: (id: Id, patch: EntryPatch) => void;
  /**
   * 배치 하나에 붙는 메모를 쓰거나 지운다 (M39) — 엑셀 셀의 코멘트와 같은 자리.
   *
   * {@link updateEntry}와 달리 **문자열 하나만** 받고, 그 대신 세 가지를 지킨다.
   *
   * 1. 앞뒤 공백을 손질한다.
   * 2. 남는 것이 없으면 {@link TimelineEntry.note}를 **키째로** 없앤다
   *    (`toggleCardDone`·`removeMemoMessage`와 같은 손질). `{ note: undefined }`를
   *    덧쓰면 키가 `undefined`인 채로 남아, 「메모 없음」이 두 가지 모양을 갖는다.
   * 3. 내용이 그대로면 아무 일도 하지 않는다 — 시트를 열었다 저장만 눌렀다고
   *    워크스페이스가 더러워지고 푸시가 한 번 더 나가면 그건 저장이 아니라 잡음이다.
   *
   * 메모는 **카드가 아니라 배치**에 붙는다: 같은 카드를 두 번 놓으면 메모도 둘이고,
   * 서로를 모른다. 그래서 이 화면에서만 보이고 보드·지도·결산에는 새지 않는다.
   * No-op for an unknown id.
   */
  updateEntryNote: (entryId: Id, note: string) => void;
  /** Removes an entry, leaving a tombstone. */
  deleteEntry: (id: Id) => void;
}

export const useWorkspaceStore = create<WorkspaceState>()(
  persist(
    (set, get) => {
      /**
       * The single funnel every named mutation goes through: builds a draft,
       * runs `body`, and commits with `dirty: true`. A `null` result means
       * "nothing to do" and leaves the store completely untouched.
       */
      const run = <T>(body: (draft: Draft, now: Millis) => T | null): T | null => {
        const now = Date.now();
        const draft = draftOf(get().workspace);
        const result = body(draft, now);
        if (result === null) return null;
        set({ workspace: draft, dirty: true });
        return result;
      };

      return {
        workspace: emptyWorkspace(),
        dirty: false,
        hydrated: false,

        mutate: (fn) =>
          set((state) => {
            const next: Workspace = { ...state.workspace };
            fn(next);
            return { workspace: next, dirty: true };
          }),

        replaceWorkspace: (ws) => set({ workspace: ws, dirty: true }),

        setDirty: (dirty) => set({ dirty }),

        markSeen: (profileId) => {
          run((draft, now) => {
            const id = profileId.trim();
            if (id === '') return null;
            draft.seenBy = { ...(draft.seenBy ?? {}), [id]: now };
            return true;
          });
        },

        markRead: (key, at) => {
          run((draft) => {
            const id = key.trim();
            if (id === '') return null;
            if (!Number.isFinite(at) || at <= 0) return null;
            const current = draft.seenBy?.[id];
            if (current !== undefined && current >= at) return null;
            draft.seenBy = { ...(draft.seenBy ?? {}), [id]: at };
            return true;
          });
        },

        addTrip: (title, currency = 'KRW') => {
          const id = run((draft, now) => {
            const tripId = newId();
            const columnOrder: Id[] = [];

            for (const seed of SEED_COLUMNS) {
              const columnId = newId();
              draft.columns[columnId] = {
                id: columnId,
                tripId,
                name: seed.name,
                color: seed.color,
                icon: seed.icon,
                // Spread, never `todo: seed.todo` — a plain column must keep
                // **no** key at all, which is the shape every pre-M29 device
                // (and the 자동 이행 rule) already reads as "not a checklist".
                ...(seed.todo ? { todo: true } : {}),
                // 같은 이유로 같은 모양 (M31): 평범한 칸에는 키가 아예 없다.
                ...(seed.budgetOnce ? { budgetOnce: true } : {}),
                // 그리고 세 번째 (M49) — 맛집 칸도 키를 든 칸만 든다.
                ...(seed.gourmet ? { gourmet: true } : {}),
                cardOrder: [],
                createdAt: now,
                updatedAt: now,
              };
              columnOrder.push(columnId);
            }

            draft.trips[tripId] = {
              id: tripId,
              title: title.trim() || '새 여행',
              currency: currency.trim() || 'KRW',
              columnOrder,
              sheetOrder: [],
              createdAt: now,
              updatedAt: now,
            };
            return tripId;
          });
          // `run` only returns null when the body asks to abort; addTrip never does.
          return id as Id;
        },

        updateTrip: (id, patch) => {
          run((draft, now) => touch<Trip>(draft.trips, id, patch, now));
        },

        deleteTrip: (id) => {
          run((draft, now) => {
            if (!draft.trips[id]) return null;

            delete draft.trips[id];
            bury(draft, 'trip', id, now);

            for (const sheet of Object.values(draft.sheets)) {
              if (sheet.tripId !== id) continue;
              delete draft.sheets[sheet.id];
              bury(draft, 'sheet', sheet.id, now);
            }
            for (const column of Object.values(draft.columns)) {
              if (column.tripId !== id) continue;
              delete draft.columns[column.id];
              bury(draft, 'column', column.id, now);
            }
            for (const card of Object.values(draft.cards)) {
              if (card.tripId !== id) continue;
              delete draft.cards[card.id];
              bury(draft, 'card', card.id, now);
            }
            for (const day of Object.values(draft.days)) {
              if (day.tripId !== id) continue;
              delete draft.days[day.id];
              bury(draft, 'day', day.id, now);
            }
            for (const entry of Object.values(draft.entries)) {
              if (entry.tripId !== id) continue;
              delete draft.entries[entry.id];
              bury(draft, 'entry', entry.id, now);
            }

            // The 메모 thread goes with the trip, and **without** a tombstone —
            // there is no memo tombstone to write (see `sync/merge`'s `MAP_OF`),
            // and none is needed: "a memo whose trip is gone is dropped" is the
            // rule merge applies on its own, so the two ends agree without one.
            // Dropping them here as well is what lets the photo GC reclaim the
            // thread's bytes on a device that never syncs.
            if (draft.memos) {
              const kept = Object.fromEntries(
                Object.entries(draft.memos).filter(([, memo]) => memo.tripId !== id),
              );
              draft.memos = Object.keys(kept).length > 0 ? kept : undefined;
            }

            // 드로우 페이지도 여행과 함께 간다 (M52a) — 메모와 같은 이유로
            // 톰스톤 없이, 병합의 「여행 없는 페이지는 버린다」 규칙이 양쪽에서
            // 같은 답을 낸다.
            if (draft.drawPages) {
              const kept = Object.fromEntries(
                Object.entries(draft.drawPages).filter(([, page]) => page.tripId !== id),
              );
              draft.drawPages = Object.keys(kept).length > 0 ? kept : undefined;
            }
            return true;
          });
        },

        addColumn: (tripId, name, color, icon) =>
          run((draft, now) => {
            const trip = draft.trips[tripId];
            if (!trip) return null;

            const columnId = newId();
            draft.columns[columnId] = {
              id: columnId,
              tripId,
              name: name.trim() || '새 카테고리',
              color,
              icon,
              cardOrder: [],
              createdAt: now,
              updatedAt: now,
            };
            draft.trips[tripId] = {
              ...trip,
              columnOrder: [...trip.columnOrder, columnId],
              updatedAt: now,
            };
            return columnId;
          }),

        updateColumn: (id, patch) => {
          run((draft, now) => touch<BoardColumn>(draft.columns, id, patch, now));
        },

        setColumnTodo: (id, todo) => {
          run((draft, now) => {
            const column = draft.columns[id];
            if (!column) return null;
            // 같은 값이면 아무 일도 없다: 카테고리 편집을 열었다 닫기만 해도
            // 워크스페이스가 dirty가 되어 NAS로 한 번 밀려가는 건, 아무것도
            // 바뀌지 않았다는 사실보다 시끄럽다.
            if (column.todo === todo) return null;
            return touch<BoardColumn>(draft.columns, id, { todo }, now);
          });
        },

        setColumnBudgetOnce: (id, budgetOnce) => {
          run((draft, now) => {
            const column = draft.columns[id];
            if (!column) return null;
            // 같은 값이면 아무 일도 없다 — `setColumnTodo`와 같은 이유다.
            if (column.budgetOnce === budgetOnce) return null;
            return touch<BoardColumn>(draft.columns, id, { budgetOnce }, now);
          });
        },

        setColumnGourmet: (id, gourmet) => {
          run((draft, now) => {
            const column = draft.columns[id];
            if (!column) return null;
            // 같은 값이면 아무 일도 없다 — `setColumnTodo`와 같은 이유다.
            if (column.gourmet === gourmet) return null;
            return touch<BoardColumn>(draft.columns, id, { gourmet }, now);
          });
        },

        deleteColumn: (id) =>
          run((draft, now) => {
            const column = draft.columns[id];
            if (!column) return null;
            const trip = draft.trips[column.tripId];
            if (!trip) return null;

            const remaining = trip.columnOrder.filter((columnId) => columnId !== id);
            // A board must keep at least one category to drop cards into.
            if (remaining.length === 0) return null;

            const fallbackId = remaining[0];
            const fallback = draft.columns[fallbackId];
            if (!fallback) return null;

            if (column.cardOrder.length > 0) {
              draft.columns[fallbackId] = {
                ...fallback,
                cardOrder: [...fallback.cardOrder, ...column.cardOrder],
                updatedAt: now,
              };
              for (const cardId of column.cardOrder) {
                touch<Card>(draft.cards, cardId, { columnId: fallbackId }, now);
              }
            }

            delete draft.columns[id];
            bury(draft, 'column', id, now);
            draft.trips[trip.id] = { ...trip, columnOrder: remaining, updatedAt: now };
            return true;
          }) === true,

        addCard: (tripId, columnId, data) =>
          run((draft, now) => {
            const column = draft.columns[columnId];
            if (!column || column.tripId !== tripId) return null;

            const cardId = newId();
            const author = getActiveProfileId();
            draft.cards[cardId] = {
              ...data,
              id: cardId,
              tripId,
              columnId,
              title: data.title.trim() || '새 카드',
              // Stamped once, here, and never patched again (M13).
              ...(author ? { createdBy: author } : {}),
              createdAt: now,
              updatedAt: now,
            };
            draft.columns[columnId] = {
              ...column,
              cardOrder: [...column.cardOrder, cardId],
              updatedAt: now,
            };
            return cardId;
          }),

        updateCard: (id, patch) => {
          run((draft, now) => touch<Card>(draft.cards, id, patch, now));
        },

        deleteCard: (id) => {
          run((draft, now) => {
            const card = draft.cards[id];
            if (!card) return null;

            delete draft.cards[id];
            bury(draft, 'card', id, now);

            const column = draft.columns[card.columnId];
            if (column) {
              draft.columns[card.columnId] = {
                ...column,
                cardOrder: column.cardOrder.filter((cardId) => cardId !== id),
                updatedAt: now,
              };
            }
            removeEntriesForCard(draft, id, now);
            return true;
          });
        },

        toggleCardDone: (id) => {
          run((draft, now) => {
            const card = draft.cards[id];
            if (!card) return null;

            if (card.doneAt) {
              // 되지어 넣는다 — `doneAt: undefined`가 아니라 키가 **없는** 카드로.
              const { doneAt: _cleared, ...rest } = card;
              draft.cards[id] = { ...rest, updatedAt: now };
              return true;
            }
            return touch<Card>(draft.cards, id, { doneAt: now }, now);
          });
        },

        moveCard: (cardId, toColumnId, toIndex) => {
          run((draft, now) => {
            const card = draft.cards[cardId];
            const target = draft.columns[toColumnId];
            if (!card || !target || target.tripId !== card.tripId) return null;
            const source = draft.columns[card.columnId];
            if (!source) return null;

            if (source.id === target.id) {
              const order = source.cardOrder.filter((id) => id !== cardId);
              order.splice(clampIndex(toIndex, order.length), 0, cardId);
              // Dropping a card back where it started is not a change.
              if (order.every((id, i) => id === source.cardOrder[i])) return null;
              draft.columns[source.id] = { ...source, cardOrder: order, updatedAt: now };
              return true;
            }

            draft.columns[source.id] = {
              ...source,
              cardOrder: source.cardOrder.filter((id) => id !== cardId),
              updatedAt: now,
            };
            const order = target.cardOrder.filter((id) => id !== cardId);
            order.splice(clampIndex(toIndex, order.length), 0, cardId);
            draft.columns[target.id] = { ...target, cardOrder: order, updatedAt: now };
            touch<Card>(draft.cards, cardId, { columnId: target.id }, now);
            return true;
          });
        },

        /* --- 지출 / 코멘트 (M6) ---------------------------------------- */

        addExpense: (cardId, amount, label, by) =>
          run((draft, now) => {
            const card = draft.cards[cardId];
            if (!card || !Number.isFinite(amount)) return null;

            const expenseId = newId();
            const expense: CardExpense = {
              id: expenseId,
              amount,
              label: label?.trim() || undefined,
              at: now,
              ...(by ? { by } : authorStamp()),
            };
            touch<Card>(
              draft.cards,
              cardId,
              { expenses: [...(card.expenses ?? []), expense] },
              now,
            );
            return expenseId;
          }),

        setExpensePayer: (cardId, expenseId, by) => {
          run((draft, now) => {
            const expenses = draft.cards[cardId]?.expenses;
            const expense = expenses?.find((item) => item.id === expenseId);
            if (!expenses || !expense || expense.by === by) return null;
            return touch<Card>(
              draft.cards,
              cardId,
              { expenses: expenses.map((item) => (item === expense ? { ...item, by } : item)) },
              now,
            );
          });
        },

        removeExpense: (cardId, expenseId) => {
          run((draft, now) => {
            const card = draft.cards[cardId];
            const kept = (card?.expenses ?? []).filter((item) => item.id !== expenseId);
            if (!card || kept.length === (card.expenses?.length ?? 0)) return null;
            // An emptied list goes back to `undefined` — exactly the shape a
            // card created before M6 has, so nothing downstream sees a special
            // case.
            return touch<Card>(
              draft.cards,
              cardId,
              { expenses: kept.length > 0 ? kept : undefined },
              now,
            );
          });
        },

        addComment: (cardId, text) =>
          run((draft, now) => {
            const card = draft.cards[cardId];
            const body = text.trim();
            if (!card || body === '') return null;

            const commentId = newId();
            const comment: CardComment = {
              id: commentId,
              text: body,
              at: now,
              ...authorStamp(),
            };
            touch<Card>(
              draft.cards,
              cardId,
              { comments: [...(card.comments ?? []), comment] },
              now,
            );
            return commentId;
          }),

        removeComment: (cardId, commentId) => {
          run((draft, now) => {
            const card = draft.cards[cardId];
            const kept = (card?.comments ?? []).filter((item) => item.id !== commentId);
            if (!card || kept.length === (card.comments?.length ?? 0)) return null;
            return touch<Card>(
              draft.cards,
              cardId,
              { comments: kept.length > 0 ? kept : undefined },
              now,
            );
          });
        },

        /* --- 사진 (M10) ------------------------------------------------ */

        addPhoto: (cardId, meta) =>
          run((draft, now) => {
            const card = draft.cards[cardId];
            if (!card) return null;
            const positive = (value: number): boolean => Number.isFinite(value) && value > 0;
            if (!positive(meta.w) || !positive(meta.h)) return null;
            const current = card.photos ?? [];
            if (current.length >= MAX_PHOTOS_PER_CARD) return null;

            const photo: CardPhoto = {
              id: meta.id,
              w: Math.round(meta.w),
              h: Math.round(meta.h),
              bytes: Number.isFinite(meta.bytes) ? Math.max(0, Math.round(meta.bytes)) : 0,
              createdAt: now,
            };
            touch<Card>(draft.cards, cardId, { photos: [...current, photo] }, now);
            return meta.id;
          }),

        removePhoto: (cardId, photoId) => {
          run((draft, now) => {
            const card = draft.cards[cardId];
            const kept = (card?.photos ?? []).filter((item) => item.id !== photoId);
            if (!card || kept.length === (card.photos?.length ?? 0)) return null;
            // Emptied goes back to `undefined` — the shape a pre-M10 card has.
            return touch<Card>(
              draft.cards,
              cardId,
              { photos: kept.length > 0 ? kept : undefined },
              now,
            );
          });
        },

        /* --- 자금 (M65) ------------------------------------------------ */

        addFund: (tripId, input) =>
          run((draft, now) => {
            const trip = draft.trips[tripId];
            const entry = cleanFund(input);
            if (!trip || !entry || fundsFull(trip)) return null;

            const fundId = newId();
            putFund(draft, tripId, { ...entry, id: fundId, createdAt: now, updatedAt: now });
            return fundId;
          }),

        updateFund: (tripId, fundId, patch) =>
          run((draft, now) => {
            const fund = draft.trips[tripId]?.funds?.[fundId];
            if (!fund || fund.deletedAt) return null;
            const next = cleanFund({ ...fund, ...patch });
            if (!next) return null;
            putFund(draft, tripId, { ...next, updatedAt: stampAfter(fund.updatedAt, now) });
            return true;
          }) === true,

        changeFundFromThisMonth: (tripId, fundId, patch) =>
          run((draft, now) => {
            const trip = draft.trips[tripId];
            const fund = trip?.funds?.[fundId];
            if (!fund?.monthly || fund.deletedAt) return null;

            const month = isoDayOf(now).slice(0, 7);
            const { monthly } = fund;
            const split = monthly.from < month;
            const plan = patch.monthly ?? monthly;
            const next = cleanFund({
              ...fund,
              ...patch,
              monthly: split ? { ...plan, from: month } : plan,
            });
            if (!next) return null;
            const updatedAt = stampAfter(fund.updatedAt, now);
            if (!split) {
              putFund(draft, tripId, { ...next, updatedAt });
              return fundId;
            }
            if (fundsFull(trip)) return null;

            // 이미 끝난 적립을 닫으면서 끝 달을 늘리면 지난 금액이 늘어난다.
            const last = monthBefore(month);
            const until = monthly.until && monthly.until < last ? monthly.until : last;
            putFund(draft, tripId, { ...fund, monthly: { ...monthly, until }, updatedAt });

            const nextId = newId();
            putFund(draft, tripId, { ...next, id: nextId, createdAt: now, updatedAt: now });
            return nextId;
          }),

        removeFund: (tripId, fundId) => {
          run((draft, now) => {
            const fund = draft.trips[tripId]?.funds?.[fundId];
            if (!fund || fund.deletedAt) return null;
            const updatedAt = stampAfter(fund.updatedAt, now);
            putFund(draft, tripId, { ...fund, deletedAt: now, updatedAt });
            return true;
          });
        },

        restoreFund: (tripId, fundId) => {
          run((draft, now) => {
            const fund = draft.trips[tripId]?.funds?.[fundId];
            if (!fund?.deletedAt) return null;
            const { deletedAt: _cleared, ...alive } = fund;
            putFund(draft, tripId, { ...alive, updatedAt: stampAfter(fund.updatedAt, now) });
            return true;
          });
        },

        /* --- 메모 (M21) ------------------------------------------------ */

        addMemoMessage: (tripId, input) =>
          run((draft, now) => {
            if (!draft.trips[tripId]) return null;

            const text = input.text?.trim() ?? '';
            const photos = (input.photos ?? []).filter((photo) => Boolean(photo?.id));
            if (text === '' && photos.length === 0) return null;

            const memoId = newId();
            const memo: MemoMessage = {
              id: memoId,
              tripId,
              ...(text !== '' ? { text } : {}),
              ...(photos.length > 0 ? { photos } : {}),
              // Stamped once, at creation, exactly like a card's `createdBy`.
              ...authorStamp(),
              createdAt: now,
              updatedAt: now,
            };
            // The map is created on first use, so a workspace with no 메모 has
            // no `memos` key — see `draftOf`.
            draft.memos = { ...(draft.memos ?? {}), [memoId]: memo };
            return memoId;
          }),

        removeMemoMessage: (id) => {
          run((draft, now) => {
            const memo = draft.memos?.[id];
            if (!memo || memo.removedAt) return null;

            // Rebuilt rather than patched: `text`/`photos` have to be *gone*,
            // not set to `undefined`, so what syncs is the empty shape and the
            // photo ids stop being referenced anywhere.
            draft.memos = {
              ...draft.memos,
              [id]: {
                id: memo.id,
                tripId: memo.tripId,
                ...(memo.by ? { by: memo.by } : {}),
                removedAt: now,
                createdAt: memo.createdAt,
                updatedAt: now,
              },
            };
            return true;
          });
        },

        /* --- 드로우 (M52a) --------------------------------------------- */

        addDrawPage: (tripId, title) =>
          run((draft, now) => {
            const trip = draft.trips[tripId];
            if (!trip) return null;

            const pageId = newId();
            const existing = Object.values(draft.drawPages ?? {})
              .filter((page) => page.tripId === tripId && !page.deletedAt)
              .map((page) => page.title);

            draft.drawPages = {
              ...(draft.drawPages ?? {}),
              [pageId]: {
                id: pageId,
                tripId,
                title: clampPageTitle(title) || nextPageTitle(existing),
                elements: {},
                elementOrder: [],
                createdAt: now,
                updatedAt: now,
              },
            };
            // 여행의 `updatedAt`은 **찍지 않는다** (M52a-fix ③). 페이지를 하나
            // 붙이는 것은 순서를 「바꾼」 것이 아니라 「늘린」 것이고, 여기서
            // 도장을 찍으면 여행 엔티티의 LWW가 상대가 방금 만든 순서를 덮는다
            // (C8). 붙인 페이지는 병합의 `reconcileOrder`가 어차피 되찾아 준다 —
            // 잃을 수 있는 것은 오직 사람이 손으로 만든 순서뿐이다.
            draft.trips[tripId] = {
              ...trip,
              drawPageOrder: [...(trip.drawPageOrder ?? []), pageId],
            };
            return pageId;
          }),

        renameDrawPage: (id, title) => {
          run((draft, now) => {
            const page = livePage(draft, id);
            // 빈 이름(공백만 적은 것 포함)은 저장이 아니라 잡음이다 — 원래 이름이
            // 그대로 남는다 (`setColumnTodo` 참조). 200자짜리 이름은 목록 한 줄을
            // 통째로 먹으므로 {@link DRAW_TITLE_MAX}에서 자른다 (M52a-fix ⑨).
            const next = clampPageTitle(title);
            if (!page || next === '' || next === page.title) return null;
            return putPageShell(draft, { ...page, title: next }, now);
          });
        },

        setDrawPageBackground: (id, background) => {
          run((draft, now) => {
            const page = livePage(draft, id);
            if (!page) return null;
            // 배경은 **껍데기**다 (M52b) — 제목과 같은 층에서 LWW로 갈린다.
            if (!background) {
              if (!page.background) return null;
              const { background: _gone, ...rest } = page;
              return putPageShell(draft, rest as DrawPage, now);
            }
            const opacity = clampOpacity(background.opacity);
            if (
              page.background?.photoId === background.photoId &&
              page.background?.opacity === opacity
            ) {
              return null;
            }
            return putPageShell(
              draft,
              { ...page, background: { photoId: background.photoId, opacity } },
              now,
            );
          });
        },

        setDrawPagePaper: (id, paper) => {
          run((draft, now) => {
            const page = livePage(draft, id);
            if (!page) return null;
            const current = page.paper ?? 'plain';
            if (current === paper) return null;
            if (paper === 'plain') {
              const { paper: _gone, ...rest } = page;
              return putPageShell(draft, rest as DrawPage, now);
            }
            return putPageShell(draft, { ...page, paper }, now);
          });
        },

        duplicateDrawPage: (id) =>
          run((draft, now) => {
            const source = livePage(draft, id);
            if (!source) return null;
            const trip = draft.trips[source.tripId];
            if (!trip) return null;

            const copyId = newId();
            const elements: Record<Id, DrawElement> = {};
            const elementOrder: Id[] = [];
            for (const elementId of source.elementOrder) {
              const element = source.elements[elementId];
              if (!element || element.deletedAt) continue;
              const nextId = newId();
              elements[nextId] = { ...element, id: nextId, updatedAt: now };
              elementOrder.push(nextId);
            }

            const existing = Object.values(draft.drawPages ?? {})
              .filter((page) => page.tripId === trip.id && !page.deletedAt)
              .map((page) => page.title);

            draft.drawPages = {
              ...(draft.drawPages ?? {}),
              [copyId]: {
                id: copyId,
                tripId: trip.id,
                title: copyPageTitle(source.title, existing),
                ...(source.background ? { background: { ...source.background } } : {}),
                ...(source.paper ? { paper: source.paper } : {}),
                elements,
                elementOrder,
                createdAt: now,
                updatedAt: now,
              },
            };

            // 사본은 원본 **바로 뒤**에 선다 — 맨 끝에 붙이면 페이지가 열 장일 때
            // 방금 만든 것을 찾으러 목록을 끝까지 내려가야 한다.
            const order = [...(trip.drawPageOrder ?? [])];
            const at = order.indexOf(source.id);
            if (at < 0) order.push(copyId);
            else order.splice(at + 1, 0, copyId);
            // `addDrawPage`와 같은 이유로 여행의 도장은 찍지 않는다 (M52a-fix ③).
            draft.trips[trip.id] = { ...trip, drawPageOrder: order };

            return copyId;
          }),

        deleteDrawPage: (id) => {
          run((draft, now) => {
            const page = livePage(draft, id);
            if (!page) return null;
            // 도장만 찍는다: 순서 배열에서 빼지 않는 이유는 실행취소가 자리를
            // 되찾아야 하기 때문이고, 병합의 TTL이 언젠가 둘 다 걷어 간다.
            putPageShell(draft, { ...page, deletedAt: now }, now);
            return true;
          });
        },

        moveDrawPage: (id, delta) => {
          run((draft, now) => {
            const page = livePage(draft, id);
            if (!page || delta === 0) return null;
            const trip = draft.trips[page.tripId];
            if (!trip) return null;

            // 지운 페이지는 화면에 없으므로 **보이는 목록** 위에서 옮긴다 —
            // 그러지 않으면 화살표 한 번이 아무 일도 하지 않는 것처럼 보인다.
            const visible = (trip.drawPageOrder ?? []).filter((pageId) => {
              const candidate = draft.drawPages?.[pageId];
              return Boolean(candidate) && !candidate?.deletedAt;
            });
            const from = visible.indexOf(id);
            const to = from + delta;
            if (from < 0 || to < 0 || to >= visible.length) return null;

            visible.splice(to, 0, ...visible.splice(from, 1));
            // 지운 페이지들은 뒤에 조용히 붙는다(순서는 살아 있는 것들의 것이다).
            const hidden = (trip.drawPageOrder ?? []).filter((pageId) => !visible.includes(pageId));
            draft.trips[trip.id] = {
              ...trip,
              drawPageOrder: [...visible, ...hidden],
              updatedAt: now,
            };
            return true;
          });
        },

        addDrawElement: (pageId, element) =>
          run((draft, now) => {
            const page = livePage(draft, pageId);
            if (!page) return null;

            const elementId = newId();
            const next = { ...element, id: elementId, updatedAt: now } as DrawElement;
            // 껍데기 시각은 그대로다 (M52a-fix ①) — 요소는 요소끼리 갈린다.
            putPageBody(draft, {
              ...page,
              elements: { ...page.elements, [elementId]: next },
              elementOrder: [...page.elementOrder, elementId],
            });
            return elementId;
          }),

        putDrawElement: (pageId, element) => {
          run((draft, now) => {
            const page = livePage(draft, pageId);
            if (!page) return null;

            // 되살린 요소는 `deletedAt`을 벗는다 — 그 도장이 남아 있으면 화면에는
            // 보이는데 상대에게는 「지운 것」으로 건너간다.
            const { deletedAt: _removed, ...rest } = element;
            const next = { ...rest, updatedAt: now } as DrawElement;
            putPageBody(draft, {
              ...page,
              elements: { ...page.elements, [element.id]: next },
              elementOrder: page.elementOrder.includes(element.id)
                ? page.elementOrder
                : [...page.elementOrder, element.id],
            });
            return true;
          });
        },

        updateDrawElement: (pageId, elementId, patch) => {
          run((draft, now) => {
            const page = livePage(draft, pageId);
            const current = page?.elements[elementId];
            if (!page || !current || current.deletedAt) return null;
            const next = { ...current, ...patch, updatedAt: now } as DrawElement;
            putPageBody(draft, { ...page, elements: { ...page.elements, [elementId]: next } });
            return true;
          });
        },

        setDrawElementOrder: (pageId, order) => {
          run((draft) => {
            const page = livePage(draft, pageId);
            if (!page) return null;

            // 온 배열을 그대로 믿지 않는다: 모르는 id는 버리고, 빠진 id는 원래
            // 자리 순서대로 **뒤에** 붙인다. 화면이 순서를 계산하는 사이에 상대의
            // 획 하나가 폴링으로 도착할 수 있고, 그 획이 층 바꾸기 한 번에
            // 사라지면 안 된다.
            const seen = new Set<Id>();
            const next: Id[] = [];
            for (const id of order) {
              if (seen.has(id) || !page.elements[id]) continue;
              seen.add(id);
              next.push(id);
            }
            for (const id of page.elementOrder) {
              if (seen.has(id) || !page.elements[id]) continue;
              seen.add(id);
              next.push(id);
            }
            if (
              next.length === page.elementOrder.length &&
              next.every((id, index) => id === page.elementOrder[index])
            ) {
              return null;
            }
            putPageBody(draft, { ...page, elementOrder: next });
            return true;
          });
        },

        deleteDrawElement: (pageId, elementId) => {
          run((draft, now) => {
            const page = livePage(draft, pageId);
            const current = page?.elements[elementId];
            if (!page || !current || current.deletedAt) return null;
            putPageBody(draft, {
              ...page,
              elements: {
                ...page.elements,
                [elementId]: { ...current, deletedAt: now, updatedAt: now },
              },
            });
            return true;
          });
        },

        /* --- 일정 (timeline) ------------------------------------------ */

        addSheet: (tripId, name) =>
          run((draft, now) => {
            const trip = draft.trips[tripId];
            if (!trip) return null;

            const sheetId = newId();
            draft.sheets[sheetId] = {
              id: sheetId,
              tripId,
              name: name.trim() || '새 일정',
              dayOrder: [],
              createdAt: now,
              updatedAt: now,
            };
            draft.trips[tripId] = {
              ...trip,
              sheetOrder: [...trip.sheetOrder, sheetId],
              updatedAt: now,
            };
            return sheetId;
          }),

        updateSheet: (id, patch) => {
          run((draft, now) => touch<Sheet>(draft.sheets, id, patch, now));
        },

        deleteSheet: (id) => {
          run((draft, now) => {
            const sheet = draft.sheets[id];
            if (!sheet) return null;

            for (const dayId of sheet.dayOrder) removeDay(draft, dayId, now);
            // Defensive: a day that lost its place in `dayOrder` still belongs
            // to this sheet and must not outlive it.
            for (const day of Object.values(draft.days)) {
              if (day.sheetId === id) removeDay(draft, day.id, now);
            }

            delete draft.sheets[id];
            bury(draft, 'sheet', id, now);

            const trip = draft.trips[sheet.tripId];
            if (trip) {
              draft.trips[trip.id] = {
                ...trip,
                sheetOrder: trip.sheetOrder.filter((sheetId) => sheetId !== id),
                updatedAt: now,
              };
            }
            return true;
          });
        },

        duplicateSheet: (sheetId, engine) =>
          run((draft, now) => {
            const source = draft.sheets[sheetId];
            if (!source) return null;
            const trip = draft.trips[source.tripId];
            if (!trip) return null;

            const copyId = newId();

            // 옛 dayId → 새 dayId. 배치의 dayId를 갈아끼우는 유일한 열쇠다.
            const dayIdMap = new Map<Id, Id>();
            const dayOrder = source.dayOrder
              .filter((dayId) => draft.days[dayId])
              .map((dayId) => {
                const day = draft.days[dayId];
                const copyDayId = newId();
                dayIdMap.set(dayId, copyDayId);
                draft.days[copyDayId] = {
                  id: copyDayId,
                  tripId: day.tripId,
                  sheetId: copyId,
                  date: day.date,
                  label: day.label,
                  createdAt: now,
                  updatedAt: now,
                };
                return copyDayId;
              });

            // `Object.values`는 부르는 순간의 스냅샷이라, 아래에서 새 배치를
            // 넣는 동안 이 목록이 자라지 않는다.
            for (const entry of Object.values(draft.entries)) {
              const copyDayId = dayIdMap.get(entry.dayId);
              if (!copyDayId) continue;
              const entryId = newId();
              draft.entries[entryId] = {
                id: entryId,
                tripId: entry.tripId,
                cardId: entry.cardId,
                dayId: copyDayId,
                startMin: entry.startMin,
                durationMin: entry.durationMin,
                // 메모는 배치에 붙는 것이므로 사본도 제 몫을 갖는다 (M39).
                // 없던 키는 없는 채로 — `undefined`를 심으면 그 배치만 모양이
                // 달라진다.
                ...(entry.note === undefined ? {} : { note: entry.note }),
                createdAt: now,
                updatedAt: now,
              };
            }

            const siblingNames = trip.sheetOrder
              .map((id) => draft.sheets[id]?.name)
              .filter((name): name is string => typeof name === 'string');

            // 안 고르면 원본에 적힌 값을 그대로 이어받는다 (M41).
            const mapEngine = engine === undefined ? source.mapEngine : engineToStore(engine);

            draft.sheets[copyId] = {
              id: copyId,
              tripId: source.tripId,
              name: copySheetName(source.name, siblingNames),
              dayOrder,
              ...(mapEngine ? { mapEngine } : {}),
              // 얕은 복사로는 두 시트가 한 다리를 같이 들게 된다 — 한쪽
              // 항공편을 고치면 다른 쪽 미리보기까지 바뀐다.
              ...(source.outboundFlight ? { outboundFlight: { ...source.outboundFlight } } : {}),
              ...(source.inboundFlight ? { inboundFlight: { ...source.inboundFlight } } : {}),
              createdAt: now,
              updatedAt: now,
            };

            draft.trips[trip.id] = {
              ...trip,
              sheetOrder: [...trip.sheetOrder, copyId],
              updatedAt: now,
            };

            return copyId;
          }),

        createSheetFromFlights: (tripId, name, opts = {}) =>
          run((draft, now) => {
            const trip = draft.trips[tripId];
            if (!trip) return null;

            const plan = planSheetDays(opts);
            const sheetId = newId();
            const sheet: Sheet = {
              id: sheetId,
              tripId,
              name: name.trim() || '새 일정',
              dayOrder: [],
              outboundFlight: opts.outbound,
              inboundFlight: opts.inbound,
              createdAt: now,
              updatedAt: now,
            };
            draft.sheets[sheetId] = sheet;

            // No `label`: `N일차` is a *position*, and freezing it here is what
            // made an insert read `2일차 · 3일차 · 3일차` (B12). The header
            // derives it from `dayOrder` instead.
            sheet.dayOrder = Array.from({ length: plan.count }, (_, index) =>
              newDay(draft, sheet, { date: plan.dates?.[index] }, now),
            );

            draft.trips[tripId] = {
              ...trip,
              sheetOrder: [...trip.sheetOrder, sheetId],
              updatedAt: now,
            };

            syncFlightPlacements(draft, sheetId, now);
            return { sheetId };
          }),

        updateSheetFlights: (sheetId, opts) => {
          run((draft, now) => {
            const sheet = draft.sheets[sheetId];
            if (!sheet) return null;

            const lifted = liftFlightPlacements(draft, sheet);

            const plan = planSheetDays(opts);
            const existing = sheet.dayOrder.filter((dayId) => draft.days[dayId]);
            let dayOrder = existing;

            if (plan.count > 0) {
              // Surviving days keep their entries and take the new date at the
              // same position — that *is* the shift by (newStart − oldStart).
              dayOrder = existing.slice(0, plan.count);
              dayOrder.forEach((dayId, index) => {
                // Only the date moves; a `label` the user typed is theirs.
                touch<Day>(draft.days, dayId, { date: plan.dates?.[index] }, now);
              });
              // Days past the end of the new range go, entries and all.
              for (const dayId of existing.slice(plan.count)) removeDay(draft, dayId, now);
              for (let index = dayOrder.length; index < plan.count; index += 1) {
                dayOrder.push(newDay(draft, sheet, { date: plan.dates?.[index] }, now));
              }
            }

            draft.sheets[sheetId] = {
              ...sheet,
              dayOrder,
              outboundFlight: opts.outbound,
              inboundFlight: opts.inbound,
              updatedAt: now,
            };

            syncFlightPlacements(draft, sheetId, now, lifted);
            clearFlightPlacements(draft, lifted, now);
            return true;
          });
        },

        addDay: (sheetId, opts) =>
          run((draft, now) => {
            const sheet = draft.sheets[sheetId];
            if (!sheet) return null;

            const dayId = newId();
            draft.days[dayId] = {
              id: dayId,
              tripId: sheet.tripId,
              sheetId,
              date: opts?.date,
              label: opts?.label,
              createdAt: now,
              updatedAt: now,
            };
            draft.sheets[sheetId] = {
              ...sheet,
              dayOrder: [...sheet.dayOrder, dayId],
              updatedAt: now,
            };
            return dayId;
          }),

        updateDay: (id, patch) => {
          run((draft, now) => touch<Day>(draft.days, id, patch, now));
        },

        deleteDay: (id) => {
          run((draft, now) => {
            const day = draft.days[id];
            if (!day) return null;

            removeDay(draft, id, now);

            const sheet = draft.sheets[day.sheetId];
            if (sheet) {
              draft.sheets[sheet.id] = {
                ...sheet,
                dayOrder: sheet.dayOrder.filter((dayId) => dayId !== id),
                updatedAt: now,
              };
            }
            return true;
          });
        },

        scheduleCard: (cardId, dayId, startMin, durationMin) =>
          run((draft, now) => {
            const card = draft.cards[cardId];
            const day = draft.days[dayId];
            if (!card || !day || day.tripId !== card.tripId) return null;

            const requested = durationMin ?? card.defaultDurationMin ?? DEFAULT_ENTRY_MIN;
            const span = clampEntry(snapMin(startMin), requested);

            const entryId = newId();
            draft.entries[entryId] = {
              id: entryId,
              tripId: card.tripId,
              cardId,
              dayId,
              startMin: span.startMin,
              durationMin: span.durationMin,
              createdAt: now,
              updatedAt: now,
            };
            return entryId;
          }),

        moveEntry: (entryId, dayId, startMin) => {
          run((draft, now) => {
            const entry = draft.entries[entryId];
            const day = draft.days[dayId];
            if (!entry || !day || day.tripId !== entry.tripId) return null;

            // 이동은 길이를 깎지 않는다 (M50) — `clampMove`가 시작을 멈추고
            // 소요는 그대로 둔다. 창을 넘길 수 없다는 사실은 시작이 서는 것으로
            // 말해야지, 일정이 짧아지는 것으로 말하면 안 된다.
            const span = clampMove(snapMin(startMin), entry.durationMin);
            // Dropping an entry back where it started is not a change.
            if (
              entry.dayId === dayId &&
              entry.startMin === span.startMin &&
              entry.durationMin === span.durationMin
            ) {
              return null;
            }
            return touch<TimelineEntry>(draft.entries, entryId, { dayId, ...span }, now);
          });
        },

        resizeEntry: (entryId, durationMin) => {
          run((draft, now) => {
            const entry = draft.entries[entryId];
            if (!entry) return null;

            const span = clampEntry(entry.startMin, durationMin);
            if (span.durationMin === entry.durationMin) return null;
            return touch<TimelineEntry>(
              draft.entries,
              entryId,
              { durationMin: span.durationMin },
              now,
            );
          });
        },

        updateEntry: (id, patch) => {
          run((draft, now) => touch<TimelineEntry>(draft.entries, id, patch, now));
        },

        updateEntryNote: (entryId, note) => {
          run((draft, now) => {
            const entry = draft.entries[entryId];
            if (!entry) return null;

            const next = note.trim();
            if (next === (entry.note ?? '')) return null;

            if (next === '') {
              // 되지어 넣는다 — `note: undefined`가 아니라 키가 **없는** 배치로.
              const { note: _cleared, ...rest } = entry;
              draft.entries[entryId] = { ...rest, updatedAt: now };
              return true;
            }
            return touch<TimelineEntry>(draft.entries, entryId, { note: next }, now);
          });
        },

        deleteEntry: (id) => {
          run((draft, now) => {
            if (!draft.entries[id]) return null;
            delete draft.entries[id];
            bury(draft, 'entry', id, now);
            return true;
          });
        },
      };
    },
    {
      /**
       * 세션 이름공간 (M46).
       *
       * `default` resolves to the historical `trip-board/workspace`, so every
       * device that has ever run this app keeps its data with nothing to
       * migrate; any other session gets a suffixed key of its own. Read here at
       * store-creation time — before `persist` starts hydrating — because a
       * device that is in session `osaka` must not spend one paint showing
       * `default`'s trips. `sync/sessionSwitch` moves it afterwards.
       */
      name: workspaceStorageKey(loadServerSession()),
      version: 1,
      storage: createJSONStorage(() => idbStorage),
      // `hydrated` and the actions are derived/ephemeral — only persist data.
      partialize: (state) => ({ workspace: state.workspace, dirty: state.dirty }),
      onRehydrateStorage: () => (_state, error) => {
        if (error) console.warn('[workspaceStore] rehydrate failed', error);
        // Mark hydrated either way so the app never gets stuck on the splash.
        useWorkspaceStore.setState({ hydrated: true });
      },
    },
  ),
);
