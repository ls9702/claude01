/**
 * 「통계」 탭의 숫자 전부 (M65).
 *
 * 카드의 돈은 저장하지 않고 볼 때마다 `utils/spend`로 센다 — 결산과 같은 함수를
 * 부르므로 두 화면이 다른 말을 할 수 없다.
 *
 * 불변식 넷:
 * - `Σ spent.placed.columns = spent.placed.total = tripSpend(...).spent`
 * - `placed + unplaced + direct = spent.total`
 * - `Σ spent.byColumn = Σ spent.byPerson = spent.total`
 * - `upcoming`에 든 카드의 지출은 모두 0
 */

import type { BoardColumn, Card, FundEntry, Id, Trip, Workspace } from '../types/models';
import { isIsoDate } from '../utils/flights';
import { cardBudget, cardSpent, tripCardIds, tripSpend, unplacedSpend } from '../utils/spend';
import { fundDay, isPlanned, isoDayOf, liveFunds, monthlyCount } from './funds';

/** 카드 한 줄. 예약금만 낸 카드 때문에 지출과 예산을 둘 다 든다. */
export interface CardLine {
  card: Card;
  spent: number;
  budget: number;
}

/** 보드의 칸 하나와 그 안에서 돈을 쓴 카드들. */
export interface ColumnLine {
  columnId: Id;
  /** 칸이 사라졌으면 없다. */
  column: BoardColumn | undefined;
  spent: number;
  cards: CardLine[];
}

/** 적은 줄 하나. */
export interface FundLine {
  entry: FundEntry;
  /** 합계에 들어간 원화. 예정이거나 환전의 낸 돈이 비었으면 0. */
  amount: number;
  /** 아직 오지 않은 날짜 — 「예정」으로 보인다. */
  planned: boolean;
  /** 매월 항목이 지금까지 쌓인 횟수. */
  times?: number;
}

export interface ExchangeLine extends FundLine {
  /** 외화 1단위의 원화 값. 낸 돈이 비었으면 없다. */
  rate?: number;
}

export interface PersonLine {
  /** 자리 id. 없으면 「함께」. */
  by?: string;
  amount: number;
}

/** 그래프의 항목 한 줄. `columnId`가 없으면 직접 적은 지출 전부다. */
export interface ColumnShare {
  columnId?: Id;
  /** 칸이 사라졌으면 없다. */
  column?: BoardColumn;
  amount: number;
}

/** 그래프의 사람 한 줄. */
export interface SpenderLine extends PersonLine {
  /** 적은 사람이 없는 영수증. 「함께」 쓴 돈과 다르다 — 누구인지 모를 뿐이다. */
  unsigned?: true;
}

export interface CurrencyLine {
  currency: string;
  received: number;
}

export interface TripStats {
  /**
   * 처음 여는 화면 셋 중 어느 것인가. `saved`는 합계에 든 모은 돈이 있을 때뿐이다 —
   * 예정만 적은 여행이 「모자라요」로 시작하지 않게.
   */
  stage: 'empty' | 'spent' | 'saved';
  /** 여행의 첫날. 날짜 있는 일자가 없으면 없다. */
  startDate?: string;
  saved: {
    total: number;
    lines: FundLine[];
    /** `total` 가운데 따로 있던 외화의 원화 값. `lines`에는 없다. */
    separate: number;
    /** 누가 넣었는지 적은 줄이 하나라도 있을 때만 찬다. 합은 `total`. */
    people: PersonLine[];
  };
  spent: {
    total: number;
    /** 일정에 넣은 카드 — 결산의 총지출과 같은 숫자. */
    placed: { total: number; columns: ColumnLine[] };
    /** 보드에만 있는 카드. */
    unplaced: { total: number; cards: CardLine[] };
    /** 직접 적은 지출. */
    direct: { total: number; lines: FundLine[] };
    /** 출발 전에 적은 돈과 그 뒤에 적은 돈. 여행 날짜가 없으면 없다. */
    split?: { before: number; after: number };
    /** `total` 전부를 항목으로 나눈 것, 많은 순. `placed.columns`와 달리 보드에만 있는 카드도 든다. */
    byColumn: ColumnShare[];
    /** `total` 전부를 사람으로 나눈 것. 많은 순, 「함께」, 적은 사람 없음. */
    byPerson: SpenderLine[];
  };
  /** 모은 돈 − 쓴 돈. */
  remaining: number;
  /** 일정에 넣은 카드 가운데 지출이 하나도 없는 것의 예산. */
  upcoming: { total: number; cards: CardLine[] };
  exchange: {
    lines: ExchangeLine[];
    /** 받은 외화의 통화별 합. */
    totals: CurrencyLine[];
    /** 모은 돈에서 바꾼 것 — 낸 돈을 적은 줄만. 「912,000원은 ¥100,000으로」의 두 숫자. */
    fromSaved: { amount: number; totals: CurrencyLine[] };
    /** 제목에 「환전」이 들었고 지출이 적힌 카드 — 쓴 돈으로도 세어지고 있다. */
    cards: CardLine[];
  };
}

const sumOf = <T>(items: readonly T[], pick: (item: T) => number): number =>
  items.reduce((sum, item) => sum + pick(item), 0);

function tripStartDate(workspace: Workspace, tripId: Id): string | undefined {
  let start: string | undefined;
  for (const day of Object.values(workspace.days)) {
    if (day.tripId !== tripId || !isIsoDate(day.date)) continue;
    if (start === undefined || day.date < start) start = day.date;
  }
  return start;
}

/** 카드를 보드의 순서로 — 금액순이면 적을 때마다 줄이 춤을 춘다. */
function cardLines(workspace: Workspace, trip: Trip, cards: readonly Card[]): CardLine[] {
  const rank = new Map<Id, number>();
  for (const columnId of trip.columnOrder) {
    for (const cardId of workspace.columns[columnId]?.cardOrder ?? []) rank.set(cardId, rank.size);
  }
  const rankOf = (card: Card): number => rank.get(card.id) ?? rank.size;
  return [...cards]
    .sort((a, b) => rankOf(a) - rankOf(b) || (a.id < b.id ? -1 : 1))
    .map((card) => ({ card, spent: cardSpent(card), budget: cardBudget(card) }));
}

function columnLines(workspace: Workspace, lines: readonly CardLine[]): ColumnLine[] {
  const columns = new Map<Id, ColumnLine>();
  for (const line of lines) {
    const { columnId } = line.card;
    const group = columns.get(columnId) ?? {
      columnId,
      column: workspace.columns[columnId],
      spent: 0,
      cards: [],
    };
    group.spent += line.spent;
    group.cards.push(line);
    columns.set(columnId, group);
  }
  return [...columns.values()];
}

function currencyLines(lines: readonly FundLine[]): CurrencyLine[] {
  const totals = new Map<string, number>();
  for (const { entry } of lines) {
    const currency = entry.receivedCurrency ?? '';
    totals.set(currency, (totals.get(currency) ?? 0) + (entry.received ?? 0));
  }
  return [...totals].map(([currency, received]) => ({ currency, received }));
}

/** 많이 넣은 사람부터, 「함께」는 맨 뒤. */
function personLines(lines: readonly FundLine[]): PersonLine[] {
  const totals = new Map<string | undefined, number>();
  for (const { entry, amount } of lines) {
    if (amount !== 0) totals.set(entry.by, (totals.get(entry.by) ?? 0) + amount);
  }
  const together = totals.get(undefined);
  totals.delete(undefined);
  if (totals.size === 0) return [];
  const people: PersonLine[] = [...totals]
    .map(([by, amount]) => ({ by, amount }))
    .sort((a, b) => b.amount - a.amount);
  return together === undefined ? people : [...people, { amount: together }];
}

/** `columns`는 보드의 순서로 온다 — 금액이 같으면 그 순서가 남는다. */
function columnShares(columns: readonly ColumnLine[], directTotal: number): ColumnShare[] {
  const shares: ColumnShare[] = columns.map(({ columnId, column, spent }) => ({
    columnId,
    column,
    amount: spent,
  }));
  if (directTotal !== 0) shares.push({ amount: directTotal });
  return shares.sort((a, b) => b.amount - a.amount);
}

function spenderLines(cards: readonly CardLine[], directs: readonly FundLine[]): SpenderLine[] {
  const people = new Map<string, number>();
  let together = 0;
  let unsigned = 0;
  for (const { card } of cards) {
    for (const expense of card.expenses ?? []) {
      const amount = cardSpent({ ...card, expenses: [expense] });
      if (expense.by) people.set(expense.by, (people.get(expense.by) ?? 0) + amount);
      else unsigned += amount;
    }
  }
  for (const { entry, amount } of directs) {
    if (entry.by) people.set(entry.by, (people.get(entry.by) ?? 0) + amount);
    else together += amount;
  }
  const lines: SpenderLine[] = [...people].map(([by, amount]) => ({ by, amount }));
  lines.sort((a, b) => b.amount - a.amount);
  return [...lines, { amount: together }, { amount: unsigned, unsigned: true as const }].filter(
    (line) => line.amount !== 0,
  );
}

function fundLine(entry: FundEntry, today: string): FundLine {
  const planned = isPlanned(entry, today);
  if (!entry.monthly) return { entry, amount: planned ? 0 : (entry.amount ?? 0), planned };
  const times = monthlyCount(entry.monthly, today);
  return { entry, amount: (entry.amount ?? 0) * times, planned, times };
}

/** 한 여행의 통계. `today`는 기기의 달력 날짜(`todayIso`). 모르는 여행이면 `null`. */
export function tripStats(workspace: Workspace, tripId: Id, today: string): TripStats | null {
  const trip = workspace.trips[tripId];
  if (!trip) return null;

  const funds = liveFunds(trip).map((entry) => fundLine(entry, today));
  const ofKind = (kind: FundEntry['kind']) => funds.filter((line) => line.entry.kind === kind);
  const saves = ofKind('save');
  const directs = ofKind('spend');
  const exchanges = ofKind('exchange');
  const held = exchanges.filter((line) => !line.planned);
  const separate = held.filter((line) => line.entry.separate);
  const swapped = held.filter((line) => !line.entry.separate && line.amount > 0);

  const placedIds = new Set(tripCardIds(workspace, tripId));
  const placed = cardLines(workspace, trip, [...placedIds].map((id) => workspace.cards[id]));
  const unplaced = cardLines(
    workspace,
    trip,
    Object.values(workspace.cards).filter((c) => c.tripId === tripId && !placedIds.has(c.id)),
  );
  const paid = (line: CardLine): boolean => line.spent !== 0;

  const separateTotal = sumOf(separate, (line) => line.amount);
  const savedTotal = sumOf(saves, (line) => line.amount) + separateTotal;

  const placedTotal = tripSpend(workspace, tripId).spent;
  const unplacedTotal = unplacedSpend(workspace, tripId).spent;
  const directTotal = sumOf(directs, (line) => line.amount);
  const spentTotal = placedTotal + unplacedTotal + directTotal;

  const spentCards = cardLines(
    workspace,
    trip,
    [...placed, ...unplaced].filter(paid).map((line) => line.card),
  );

  const upcoming = placed.filter((line) => !paid(line) && line.budget > 0);
  const upcomingTotal = sumOf(upcoming, (line) => line.budget);

  const startDate = tripStartDate(workspace, tripId);
  const before =
    startDate === undefined
      ? 0
      : sumOf([...placed, ...unplaced], ({ card }) =>
          // 셈은 `cardSpent`의 것 — 이른 영수증만 남긴 카드로 묻는다.
          cardSpent({
            ...card,
            expenses: card.expenses?.filter((expense) => isoDayOf(expense.at) < startDate),
          }),
        ) + sumOf(directs, (line) => (fundDay(line.entry) < startDate ? line.amount : 0));

  return {
    stage:
      savedTotal > 0
        ? 'saved'
        : funds.length > 0 || spentTotal > 0 || upcomingTotal > 0
          ? 'spent'
          : 'empty',
    ...(startDate === undefined ? {} : { startDate }),
    saved: {
      total: savedTotal,
      lines: saves,
      separate: separateTotal,
      people: personLines([...saves, ...separate]),
    },
    spent: {
      total: spentTotal,
      placed: { total: placedTotal, columns: columnLines(workspace, placed.filter(paid)) },
      unplaced: { total: unplacedTotal, cards: unplaced.filter(paid) },
      direct: { total: directTotal, lines: directs },
      ...(startDate === undefined ? {} : { split: { before, after: spentTotal - before } }),
      byColumn: columnShares(columnLines(workspace, spentCards), directTotal),
      byPerson: spenderLines(spentCards, directs),
    },
    remaining: savedTotal - spentTotal,
    upcoming: { total: upcomingTotal, cards: upcoming },
    exchange: {
      lines: exchanges.map((line) => {
        const { amount, received } = line.entry;
        return amount && received ? { ...line, rate: amount / received } : line;
      }),
      totals: currencyLines(held),
      fromSaved: { amount: sumOf(swapped, (line) => line.amount), totals: currencyLines(swapped) },
      cards: [...placed, ...unplaced].filter(
        (line) => paid(line) && line.card.title.includes('환전'),
      ),
    },
  };
}
