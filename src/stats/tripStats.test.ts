import { describe, expect, it } from 'vitest';
import { emptyWorkspace, type Card, type FundEntry, type Id, type Workspace } from '../types/models';
import { tripSpend } from '../utils/spend';
import { tripStats } from './tripStats';

/** 여행은 5월 3일에 떠난다. 오늘은 4월 10일이다. */
const TODAY = '2026-04-10';
const BEFORE = new Date(2026, 3, 1, 12).getTime();
const ON_DAY_ONE = new Date(2026, 4, 3, 0, 30).getTime();

const stamps = { createdAt: BEFORE, updatedAt: BEFORE };

/** 칸 둘(이동수단·숙소), 날짜 있는 이틀. */
function scaffold(): Workspace {
  const ws = emptyWorkspace();
  ws.trips.t = {
    id: 't',
    title: '오사카',
    currency: 'KRW',
    columnOrder: ['move', 'stay'],
    sheetOrder: ['s'],
    ...stamps,
  };
  ws.sheets.s = { id: 's', tripId: 't', name: '본편', dayOrder: ['d1', 'd2'], ...stamps };
  ws.days.d1 = { id: 'd1', tripId: 't', sheetId: 's', date: '2026-05-03', ...stamps };
  ws.days.d2 = { id: 'd2', tripId: 't', sheetId: 's', date: '2026-05-04', ...stamps };
  for (const id of ['stay', 'move']) {
    ws.columns[id] = { id, tripId: 't', name: id, color: 'sky', icon: '📌', cardOrder: [], ...stamps };
  }
  return ws;
}

function addCard(
  ws: Workspace,
  id: Id,
  columnId: Id,
  opts: { paid?: [amount: number, at?: number][]; budget?: number; title?: string; days?: Id[] },
): Card {
  ws.cards[id] = {
    id,
    tripId: 't',
    columnId,
    title: opts.title ?? id,
    budget: opts.budget,
    expenses: opts.paid?.map(([amount, at = BEFORE], i) => ({ id: `${id}${i}`, amount, at })),
    ...stamps,
  };
  ws.columns[columnId].cardOrder.push(id);
  for (const dayId of opts.days ?? []) {
    const entryId = `${id}-${dayId}`;
    ws.entries[entryId] = {
      id: entryId,
      tripId: 't',
      cardId: id,
      dayId,
      startMin: 600,
      durationMin: 60,
      ...stamps,
    };
  }
  return ws.cards[id];
}

function addFund(ws: Workspace, id: Id, fund: Omit<FundEntry, 'id' | 'createdAt' | 'updatedAt'>): void {
  ws.trips.t.funds = { ...ws.trips.t.funds, [id]: { ...stamps, ...fund, id } };
}

/** 내역서 2절의 그림과 비슷한 여행 하나. */
function osaka(): Workspace {
  const ws = scaffold();
  addCard(ws, 'hotel', 'stay', { paid: [[300_000], [340_000, ON_DAY_ONE]], budget: 640_000, days: ['d1', 'd2'] });
  addCard(ws, 'air', 'move', { paid: [[420_000]], days: ['d1'] });
  addCard(ws, 'usj', 'move', { budget: 200_000, days: ['d2'] });
  addCard(ws, 'pass', 'move', { budget: 100_000, days: ['d1', 'd2'] });
  addCard(ws, 'free', 'move', { days: ['d1'] });
  addCard(ws, 'swap', 'stay', { title: '환전하기', paid: [[40_000]] });
  addCard(ws, 'idea', 'move', { budget: 900_000 });
  addFund(ws, 'month', { kind: 'save', amount: 200_000, by: 'song', monthly: { from: '2025-11', day: 10 } });
  addFund(ws, 'bonus', { kind: 'save', amount: 500_000, by: 'hoyabom', date: '2026-03-01' });
  addFund(ws, 'pot', { kind: 'save', amount: 100_000, date: '2026-03-02' });
  addFund(ws, 'august', { kind: 'save', amount: 70_000, by: 'song', date: '2026-08-01' });
  addFund(ws, 'insure', { kind: 'spend', amount: 60_000, label: '보험', date: '2026-03-02' });
  addFund(ws, 'gift', { kind: 'spend', amount: 5_000, label: '선물', date: '2026-05-04' });
  return ws;
}

const stats = (ws: Workspace, today = TODAY) => tripStats(ws, 't', today)!;

describe('쓴 돈', () => {
  it('칸별 줄의 합 = 일정에 넣은 카드 = 결산의 총지출', () => {
    const ws = osaka();
    const { placed } = stats(ws).spent;
    expect(placed.total).toBe(tripSpend(ws, 't').spent);
    expect(placed.total).toBe(1_060_000);
    expect(placed.columns.reduce((sum, line) => sum + line.spent, 0)).toBe(placed.total);
    // 보드의 칸 순서이고, 돈을 안 쓴 카드는 줄이 되지 않는다.
    expect(placed.columns.map((line) => [line.column?.id, line.spent, line.cards.map((c) => c.card.id)])).toEqual([
      ['move', 420_000, ['air']],
      ['stay', 640_000, ['hotel']],
    ]);
  });

  it('일정에 넣은 카드 + 보드에만 있는 카드 + 직접 적은 지출 = 쓴 돈', () => {
    const { spent } = stats(osaka());
    expect(spent.unplaced).toMatchObject({ total: 40_000, cards: [{ spent: 40_000 }] });
    expect(spent.direct.total).toBe(60_000);
    expect(spent.total).toBe(spent.placed.total + spent.unplaced.total + spent.direct.total);
    expect(spent.total).toBe(1_160_000);
  });

  it('출발하는 날부터 적은 돈은 「그 뒤」다', () => {
    // 호텔 잔금만 출발일 0시 반에 적었다.
    expect(stats(osaka()).spent.split).toEqual({ before: 820_000, after: 340_000 });
    // 직접 적은 지출은 적은 날이 아니라 그 날짜로 가른다.
    expect(stats(osaka(), '2026-05-04').spent.split).toEqual({ before: 820_000, after: 345_000 });
  });

  it('여행 날짜가 없으면 가르지 않는다', () => {
    const ws = osaka();
    for (const day of Object.values(ws.days)) delete day.date;
    const got = stats(ws);
    expect('split' in got.spent || 'startDate' in got).toBe(false);
    expect(got.spent.total).toBe(1_160_000);
  });
});

describe('그래프', () => {
  const sum = (lines: readonly { amount: number }[]) =>
    lines.reduce((total, line) => total + line.amount, 0);

  it('항목별은 쓴 돈 전부 — 보드에만 있는 카드와 직접 적은 지출까지, 많은 순', () => {
    const { spent } = stats(osaka());
    // stay 640,000에 배치하지 않은 「환전하기」 40,000이 더해진다. 5/4 선물은 예정이라 없다.
    expect(spent.byColumn.map((line) => [line.column?.id, line.amount])).toEqual([
      ['stay', 680_000],
      ['move', 420_000],
      [undefined, 60_000],
    ]);
    expect(sum(spent.byColumn)).toBe(spent.total);
  });

  it('금액이 같으면 보드의 칸 순서다', () => {
    const ws = scaffold();
    addCard(ws, 'inn', 'stay', { paid: [[1_000]], days: ['d1'] });
    addCard(ws, 'bus', 'move', { paid: [[1_000]] });
    addFund(ws, 'esim', { kind: 'spend', amount: 1_000, label: '유심' });
    expect(stats(ws).spent.byColumn.map((line) => line.columnId)).toEqual(['move', 'stay', undefined]);
  });

  it('사람별은 영수증마다 나누고, 「함께」와 적은 사람 없음을 섞지 않는다', () => {
    const ws = osaka();
    const [deposit, rest] = ws.cards.hotel.expenses!;
    deposit.by = 'song';
    rest.by = 'hoyabom';
    ws.cards.swap.expenses![0].by = 'song';
    addFund(ws, 'esim', { kind: 'spend', amount: 9_000, label: '유심', by: 'song' });
    addFund(ws, 'later', { kind: 'spend', amount: 1, label: '예정', by: 'p3', date: '2026-08-01' });
    const { spent } = stats(ws);
    expect(spent.byPerson).toEqual([
      { by: 'song', amount: 349_000 },
      { by: 'hoyabom', amount: 340_000 },
      { amount: 60_000 },
      { amount: 420_000, unsigned: true },
    ]);
    expect(sum(spent.byPerson)).toBe(spent.total);
    expect(sum(spent.byColumn)).toBe(spent.total);
  });

  it('쓴 돈이 없으면 줄도 없다', () => {
    const { byColumn, byPerson } = stats(scaffold()).spent;
    expect([byColumn, byPerson]).toEqual([[], []]);
  });
});

describe('모은 돈', () => {
  it('매월은 횟수만큼, 미래 날짜는 예정으로만', () => {
    const { saved, remaining, spent } = stats(osaka());
    expect(saved.total).toBe(6 * 200_000 + 500_000 + 100_000);
    expect(saved.lines.map((line) => [line.entry.id, line.amount, line.planned, line.times])).toEqual([
      ['month', 1_200_000, false, 6],
      ['bonus', 500_000, false, undefined],
      ['pot', 100_000, false, undefined],
      ['august', 0, true, undefined],
    ]);
    expect(remaining).toBe(saved.total - spent.total);
  });

  it('여행 날짜를 바꿔도 쌓인 돈은 그대로다', () => {
    const ws = osaka();
    const { total } = stats(ws).saved;
    ws.days.d1.date = '2026-01-01';
    expect(stats(ws).saved.total).toBe(total);
  });

  it('사람별 합은 모은 돈이고 「함께」가 맨 뒤다', () => {
    const { saved } = stats(osaka());
    expect(saved.people).toEqual([
      { by: 'song', amount: 1_200_000 },
      { by: 'hoyabom', amount: 500_000 },
      { amount: 100_000 },
    ]);
  });

  it('누가 넣었는지 아무도 안 적었으면 사람별이 없다', () => {
    const ws = scaffold();
    addFund(ws, 'pot', { kind: 'save', amount: 100_000 });
    expect(stats(ws).saved.people).toEqual([]);
  });

  it('지운 줄과 모르는 종류는 어디에도 없다', () => {
    const ws = scaffold();
    addFund(ws, 'gone', { kind: 'save', amount: 1, deletedAt: 5 });
    addFund(ws, 'alien', { kind: 'loan' as 'save', amount: 1 });
    const got = stats(ws);
    expect([got.saved.total, got.spent.total, got.saved.lines.length]).toEqual([0, 0, 0]);
  });
});

describe('앞으로 낼 돈', () => {
  it('일정에 넣고 지출이 하나도 없는 카드의 예산만 — 카드마다 한 번', () => {
    const { upcoming } = stats(osaka());
    expect(upcoming.total).toBe(300_000);
    expect(upcoming.cards.map((line) => line.card.id)).toEqual(['usj', 'pass']);
    expect(upcoming.cards.every((line) => line.spent === 0)).toBe(true);
  });

  it('예약금만 낸 카드는 지출 줄에 예산과 함께 선다', () => {
    const [, stay] = stats(osaka()).spent.placed.columns;
    expect(stay.cards[0]).toMatchObject({ spent: 640_000, budget: 640_000 });
  });
});

describe('환전', () => {
  function withExchanges(): Workspace {
    const ws = osaka();
    const swap = { kind: 'exchange' as const, receivedCurrency: 'JPY' };
    addFund(ws, 'x1', { ...swap, amount: 912_000, received: 100_000, date: '2026-04-10' });
    addFund(ws, 'x2', { ...swap, amount: 50_000, received: 5_000, separate: true, by: 'song' });
    addFund(ws, 'x3', { ...swap, received: 3_000, separate: true });
    addFund(ws, 'x4', { ...swap, received: 700 });
    addFund(ws, 'x5', { ...swap, amount: 140_000, received: 100, receivedCurrency: 'USD' });
    addFund(ws, 'later', { ...swap, amount: 9_000, received: 1_000, date: '2026-04-11' });
    return ws;
  }

  it('따로 있던 돈만 모은 돈에 더한다 — 원화 값을 적었을 때만', () => {
    const base = stats(osaka());
    const got = stats(withExchanges());
    expect(got.saved.separate).toBe(50_000);
    expect(got.saved.total).toBe(base.saved.total + 50_000);
    expect(got.spent.total).toBe(base.spent.total);
    expect(got.saved.people[0]).toEqual({ by: 'song', amount: 1_250_000 });
    expect(got.saved.people.reduce((sum, line) => sum + line.amount, 0)).toBe(got.saved.total);
  });

  it('통화별 합에는 예정을 넣지 않는다', () => {
    const { exchange } = stats(withExchanges());
    expect(Object.fromEntries(exchange.totals.map((line) => [line.currency, line.received]))).toEqual({
      JPY: 108_700,
      USD: 100,
    });
    expect(exchange.lines).toHaveLength(6);
    expect(exchange.lines.find((line) => line.entry.id === 'x1')?.rate).toBe(9.12);
    expect(exchange.lines.find((line) => line.entry.id === 'x3')?.rate).toBeUndefined();
    expect(exchange.lines.find((line) => line.entry.id === 'later')).toMatchObject({ planned: true, amount: 0 });
  });

  it('「모은 돈에서 바꾼」 두 숫자는 낸 돈을 적은 줄끼리 맞는다', () => {
    const { fromSaved } = stats(withExchanges()).exchange;
    expect(fromSaved.amount).toBe(1_052_000);
    expect(Object.fromEntries(fromSaved.totals.map((line) => [line.currency, line.received]))).toEqual({
      JPY: 100_000,
      USD: 100,
    });
  });

  it('제목에 「환전」이 든 지출 카드를 알려 준다', () => {
    const ws = osaka();
    addCard(ws, 'swap2', 'move', { title: '환전 예약', budget: 5 });
    expect(stats(ws).exchange.cards.map((line) => line.card.id)).toEqual(['swap']);
  });
});

describe('처음 여는 화면', () => {
  it('모르는 여행이면 null', () => {
    expect(tripStats(scaffold(), 'nope', TODAY)).toBeNull();
  });

  it('아무것도 없음 / 돈은 있는데 모은 돈이 없음 / 모은 돈이 있음', () => {
    const ws = scaffold();
    addCard(ws, 'free', 'move', { days: ['d1'] });
    expect(stats(ws).stage).toBe('empty');
    // 예정만 적은 여행도 「모자라요」로 시작하지 않는다.
    addFund(ws, 'august', { kind: 'save', amount: 70_000, date: '2026-08-01' });
    expect(stats(ws).stage).toBe('spent');
    expect(stats(ws, '2026-08-01').stage).toBe('saved');

    const cardsOnly = scaffold();
    addCard(cardsOnly, 'air', 'move', { paid: [[1]] });
    expect(stats(cardsOnly).stage).toBe('spent');
  });
});
