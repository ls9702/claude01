import { expect, test, type Page } from '@playwright/test';
import { startMockApi, type MockApi } from './mock-api';

/**
 * 「통계」 탭 (M65).
 *
 * 식 자체는 `stats/*.test.ts`가 지킨다. 여기서 보는 것은 화면이 그 숫자를 그대로
 * 말하는가, 적은 줄이 남는가, 그리고 좁은 화면에 들어맞는가이다.
 */

/** 여행 첫날(7/3)의 23일 전. */
const NOW = '2026-06-10T10:00:00Z';

const WORKSPACE_KEY = 'trip-board/workspace';

interface SeedCard {
  id: string;
  column: 'move' | 'food' | 'stay';
  title: string;
  budget?: number;
  /** 숫자 하나면 한 사람(song)의 영수증 한 장. */
  spent?: number | [amount: number, by?: string][];
  placed?: boolean;
}

interface Seed {
  title?: string;
  cards?: SeedCard[];
  funds?: Record<string, unknown>[];
  /** 상대가 적은 안 읽은 메모의 수. */
  memos?: number;
}

/** 하루짜리 일정 하나와 칸 셋을 가진 여행. */
function seedWorkspace({ title = '오사카', cards = [], funds = [], memos = 0 }: Seed) {
  const stamp = { createdAt: 1, updatedAt: 1 };
  const inTrip = { tripId: 't1', ...stamp };
  const columns = [
    ['move', '이동수단', 'sky', '🚗'],
    ['food', '식사', 'amber', '🍽️'],
    ['stay', '숙소', 'rose', '🏨'],
  ] as const;
  const byId = <T extends { id: string }>(items: T[]) =>
    Object.fromEntries(items.map((item) => [item.id, item]));

  return {
    schemaVersion: 1,
    trips: {
      t1: {
        id: 't1',
        title,
        currency: 'KRW',
        localCurrency: 'JPY',
        fxRate: 9,
        columnOrder: columns.map(([id]) => id),
        sheetOrder: ['s1'],
        ...(funds.length > 0
          ? { funds: byId(funds.map((fund, i) => ({ id: `f${i}`, ...stamp, ...fund }))) }
          : {}),
        ...stamp,
      },
    },
    sheets: { s1: { id: 's1', name: '일정 1', dayOrder: ['d1'], ...inTrip } },
    columns: byId(
      columns.map(([id, name, color, icon]) => ({
        id,
        name,
        color,
        icon,
        cardOrder: cards.filter((card) => card.column === id).map((card) => card.id),
        ...inTrip,
      })),
    ),
    cards: byId(
      cards.map((card) => ({
        id: card.id,
        columnId: card.column,
        title: card.title,
        ...(card.budget ? { budget: card.budget } : {}),
        ...(card.spent
          ? {
              expenses: (typeof card.spent === 'number'
                ? [[card.spent, 'song'] as const]
                : card.spent
              ).map(([amount, by], i) => ({ id: `${card.id}-${i}`, amount, by, at: 1 })),
            }
          : {}),
        ...inTrip,
      })),
    ),
    days: { d1: { id: 'd1', sheetId: 's1', date: '2026-07-03', ...inTrip } },
    entries: byId(
      cards
        .filter((card) => card.placed)
        .map((card, i) => ({
          id: `e-${card.id}`,
          sheetId: 's1',
          dayId: 'd1',
          cardId: card.id,
          startMin: 540 + i * 60,
          endMin: 600 + i * 60,
          durationMin: 60,
          ...inTrip,
        })),
    ),
    memos: byId(
      Array.from({ length: memos }, (_, i) => ({
        id: `m${i}`,
        text: `메모 ${i}`,
        by: 'hoyabom',
        ...inTrip,
      })),
    ),
    tombstones: [],
  };
}

const CARDS: SeedCard[] = [
  { id: 'k-hotel', column: 'stay', title: '난바 호텔', budget: 640_000, spent: 640_000, placed: true },
  { id: 'k-train', column: 'move', title: '라피트 왕복', budget: 50_000, spent: 20_000, placed: true },
  { id: 'k-meal', column: 'food', title: '이치란', budget: 40_000, placed: true },
  { id: 'k-idea', column: 'move', title: '주유 패스', spent: 30_000 },
];

/** 저장된 워크스페이스를 갈아 끼우고 통계 탭을 연다. */
async function openSeeded(page: Page, seed: Seed): Promise<void> {
  await page.clock.setFixedTime(new Date(NOW));
  await page.goto('/');
  await expect(page.getByTestId('tab-bar')).toBeVisible();
  await page.evaluate(
    ([key, value]) => {
      localStorage.setItem('trip-board/ui', JSON.stringify({ activeTripId: 't1' }));
      return new Promise<void>((resolve, reject) => {
        const open = indexedDB.open('trip-board');
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const tx = open.result.transaction('state', 'readwrite');
          tx.objectStore('state').put(value, key);
          tx.oncomplete = () => resolve();
          tx.onerror = () => reject(tx.error);
        };
      });
    },
    [
      WORKSPACE_KEY,
      JSON.stringify({ state: { workspace: seedWorkspace(seed), dirty: false }, version: 1 }),
    ],
  );
  await page.reload();
  await page.getByTestId('tab-stats').click();
  await expect(page.getByTestId('view-stats')).toBeVisible();
}

/** 저장은 조금 늦게 쓰인다 — 새로고침하기 전에 디스크를 본다. */
async function waitForPersisted(page: Page, needle: string): Promise<void> {
  await expect
    .poll(() =>
      page.evaluate(
        (key) =>
          new Promise<string>((resolve) => {
            const open = indexedDB.open('trip-board');
            open.onerror = () => resolve('');
            open.onsuccess = () => {
              const read = open.result.transaction('state').objectStore('state').get(key);
              read.onsuccess = () => resolve(String(read.result ?? ''));
              read.onerror = () => resolve('');
            };
          }),
        WORKSPACE_KEY,
      ),
    )
    .toContain(needle);
}

const row = (page: Page, text: string) =>
  page.getByTestId('stats-fund-row').filter({ hasText: text });

const amountOf = (page: Page, testId: string, amount: number) =>
  expect(page.getByTestId(testId)).toHaveAttribute('data-amount', String(amount));

type GraphName = 'columns' | 'spenders' | 'savers';

const graphRows = (page: Page, name: GraphName) =>
  page.getByTestId(`stats-graph-${name}`).getByTestId('stats-graph-row');

/** 그래프 한 묶음의 줄들 — 무엇, 금액, 비율. */
const graphLines = (page: Page, name: GraphName) =>
  graphRows(page, name).evaluateAll((rows: HTMLElement[]) =>
    rows.map(({ dataset }) => [dataset.key, Number(dataset.amount), Number(dataset.percent)]),
  );

/** 시트를 저장하고 닫힐 때까지. */
async function saveFund(page: Page): Promise<void> {
  await page.getByTestId('fund-save').click();
  await expect(page.getByTestId('fund-sheet')).toHaveCount(0);
}

/** 한 번 넣은 돈을 적는다. */
async function addSaving(page: Page, amount: number, label: string): Promise<void> {
  await page.getByTestId('stats-add-save').click();
  await page.getByTestId('fund-amount').fill(String(amount));
  await page.getByTestId('fund-label').fill(label);
  await saveFund(page);
}

/* ------------------------------------------------------------------ *
 * 1. 읽는 화면
 * ------------------------------------------------------------------ */

test('여행을 고르지 않으면 무엇을 볼지 묻는다', async ({ page }) => {
  await page.goto('/');
  await page.getByTestId('tab-stats').click();
  await expect(page).toHaveURL(/#\/stats$/);
  await expect(page.getByTestId('stats-goto-trips')).toBeVisible();

  await openSeeded(page, {});
  await page.evaluate(() => localStorage.removeItem('trip-board/ui'));
  await page.reload();
  await page.getByTestId('tab-stats').click();
  await page.getByTestId('stats-trip-option').filter({ hasText: '오사카' }).click();
  await expect(page.getByTestId('stats-trip-title')).toHaveText('오사카 · D-23');
});

test('첫 화면은 셋이다 — 없음, 지출만, 모은 돈', async ({ page }) => {
  await openSeeded(page, {});
  await expect(page.getByTestId('stats-empty')).toBeVisible();
  await expect(page.getByTestId('stats-summary')).toHaveCount(0);
  await page.getByTestId('stats-empty-exchange').click();
  await expect(page.getByTestId('fund-received')).toBeVisible();
  await page.getByTestId('sheet-close').click();

  // 모은 돈을 안 적은 여행은 「모자라요」로 시작하지 않는다.
  await openSeeded(page, { cards: CARDS });
  const summary = page.getByTestId('stats-summary');
  await expect(summary).toHaveAttribute('data-stage', 'spent');
  await amountOf(page, 'stats-spent-total', 690_000);
  await expect(page.getByTestId('stats-remaining')).toHaveCount(0);
  await expect(page.getByTestId('stats-percent')).toHaveCount(0);
  await expect(summary).not.toContainText('모자라요');

  await page.getByTestId('stats-start-saving').click();
  await page.getByTestId('fund-amount').fill('1000000');
  await saveFund(page);
  await expect(summary).toHaveAttribute('data-stage', 'saved');
  await amountOf(page, 'stats-remaining', 310_000);
  await amountOf(page, 'stats-saved-total', 1_000_000);
  await expect(page.getByTestId('stats-percent')).toHaveText('69% 썼어요');
  await expect(page.getByTestId('stats-upcoming-note')).toContainText('다 내면 270,000원 남아요');
});

test('쓴 돈이 모은 돈보다 많으면 모자란 만큼을 말한다', async ({ page }) => {
  await openSeeded(page, { cards: CARDS, funds: [{ kind: 'save', amount: 500_000 }] });
  await expect(page.getByTestId('stats-remaining')).toHaveText('190,000원 모자라요');
  await expect(page.getByTestId('stats-percent')).toHaveAttribute('data-percent', '138');
});

test('카드의 지출이 저절로 모이고, 일정에 넣은 카드의 합은 결산과 같다', async ({ page }) => {
  await openSeeded(page, { cards: CARDS });

  await amountOf(page, 'stats-placed', 660_000);
  const columns = page.getByTestId('stats-column-row');
  // 지출이 없는 칸(식사)은 줄을 세우지 않는다.
  await expect(columns).toHaveCount(2);
  await expect(page.getByTestId('stats-card-row')).toHaveCount(0);
  await columns.filter({ hasText: '이동수단' }).click();
  await expect(page.getByTestId('stats-card-row')).toHaveCount(1);
  // 예약금만 낸 카드는 예산도 함께 보인다.
  await expect(page.getByTestId('stats-card-row')).toContainText('예산 50,000원');

  await amountOf(page, 'stats-unplaced', 30_000);
  await page.getByTestId('stats-unplaced').click();
  await expect(page.getByTestId('stats-card-row').filter({ hasText: '주유 패스' })).toBeVisible();

  // 지출이 하나도 없는 카드만 앞으로 낼 돈이다.
  await amountOf(page, 'stats-upcoming-toggle', 40_000);
  await page.getByTestId('stats-upcoming-toggle').click();
  await expect(
    page.getByTestId('stats-upcoming').getByTestId('stats-card-row'),
  ).toHaveText([/이치란/]);

  await page.getByTestId('tab-trips').click();
  await page.getByTestId('trip-recap-open').click();
  await amountOf(page, 'recap-spent', 660_000);
  await page.getByTestId('recap-open-stats').click();
  await expect(page).toHaveURL(/#\/stats$/);
  await expect(page.getByTestId('recap-sheet')).toHaveCount(0);
  await amountOf(page, 'stats-placed', 660_000);
});

test('카드 줄을 누르면 보드에서 그 카드가 열리고, 고친 지출이 바로 보인다', async ({ page }) => {
  await openSeeded(page, { cards: CARDS });
  await page.getByTestId('stats-column-row').filter({ hasText: '숙소' }).click();
  await page.getByTestId('stats-card-row').filter({ hasText: '난바 호텔' }).click();

  await expect(page).toHaveURL(/#\/board$/);
  await expect(page.getByTestId('card-title-input')).toHaveValue('난바 호텔');
  await page.getByTestId('card-expense-amount-input').fill('10000');
  await page.getByTestId('card-expense-add').click();
  // 장부의 칸은 현지 통화다 — ¥10,000은 90,000원.
  await expect(page.getByTestId('card-expense-total')).toHaveAttribute('data-total', '730000');
  await page.getByTestId('sheet-close').click();

  await page.getByTestId('tab-stats').click();
  await amountOf(page, 'stats-placed', 750_000);
});

test('그래프의 항목별 합과 사람별 합은 저마다 쓴 돈과 같다', async ({ page }) => {
  await openSeeded(page, {
    cards: [
      {
        id: 'k-hotel',
        column: 'stay',
        title: '난바 호텔',
        spent: [[300_000, 'song'], [350_000, 'hoyabom'], [2_000]],
        placed: true,
      },
      { id: 'k-train', column: 'move', title: '라피트', spent: [[40_000, 'song']], placed: true },
      { id: 'k-idea', column: 'move', title: '주유 패스', spent: [[30_000, 'song']] },
    ],
    funds: [
      { kind: 'spend', amount: 100_000, label: '보험' },
      { kind: 'spend', amount: 90_000, label: '예정', date: '2026-08-01' },
    ],
  });
  await amountOf(page, 'stats-spent-total', 822_000);

  // 많은 순. 이동수단에는 보드에만 있는 카드까지 들어 있다.
  expect(await graphLines(page, 'columns')).toEqual([
    ['stay', 652_000, 79],
    ['direct', 100_000, 12],
    ['move', 70_000, 9],
  ]);
  await expect(page.getByTestId('stats-graph-columns')).toContainText('보드에만 있는 카드까지');

  // 한 카드의 영수증도 적은 사람마다 나뉜다. 「함께」와 적은 사람 없음은 다른 줄이다.
  expect(await graphLines(page, 'spenders')).toEqual([
    ['song', 370_000, 45],
    ['hoyabom', 350_000, 43],
    ['together', 100_000, 12],
    ['unsigned', 2_000, 0],
  ]);
  await expect(graphRows(page, 'spenders').last()).toContainText('적은 사람 없음');
  await expect(graphRows(page, 'spenders').last()).toContainText('1% 미만');
  await expect(page.getByTestId('stats-graph-savers')).toHaveCount(0);
});

test('그릴 돈이 없으면 그래프도 없다', async ({ page }) => {
  await openSeeded(page, { cards: [{ ...CARDS[2] }] });
  await expect(page.getByTestId('stats-upcoming-toggle')).toBeVisible();
  await expect(page.getByTestId('stats-graph')).toHaveCount(0);
});

/* ------------------------------------------------------------------ *
 * 2. 적는 시트
 * ------------------------------------------------------------------ */

test('모은 돈을 적으면 누가 넣었는지로도 나뉘고, 새로고침해도 남는다', async ({ page }) => {
  await openSeeded(page, { cards: CARDS });

  await page.getByTestId('stats-add-save').click();
  await expect(page.getByTestId('fund-save')).toBeDisabled();
  await page.getByTestId('fund-amount').fill('0');
  await expect(page.getByTestId('fund-amount-error')).toBeVisible();
  await expect(page.getByTestId('fund-save')).toBeDisabled();
  await page.getByTestId('fund-amount').fill('500000');
  await page.getByTestId('fund-label').fill('보너스');
  // 총무가 적어도 총무의 돈이 되지 않는다.
  await expect(page.getByTestId('fund-by')).toHaveValue('');
  await page.getByTestId('fund-by').selectOption('hoyabom');
  // 두 번 눌러도 한 줄이다.
  await page.getByTestId('fund-save').dblclick();
  await expect(page.getByTestId('fund-sheet')).toHaveCount(0);
  await expect(row(page, '보너스')).toHaveCount(1);

  await addSaving(page, 200_000, '회비');
  expect(await graphLines(page, 'savers')).toEqual([
    ['hoyabom', 500_000, 71],
    ['together', 200_000, 29],
  ]);
  await amountOf(page, 'stats-saved-total', 700_000);

  await waitForPersisted(page, '회비');
  await page.reload();
  await amountOf(page, 'stats-saved-total', 700_000);
  await expect(page.getByTestId('stats-fund-row')).toHaveCount(2);
});

test('매월 적립은 횟수를 세고, 금액을 고칠 때 이번 달부터와 처음부터를 고른다', async ({
  page,
}) => {
  await openSeeded(page, { cards: CARDS });

  await page.getByTestId('stats-add-save').click();
  await page.getByTestId('fund-monthly').click();
  await page.getByTestId('fund-amount').fill('200000');
  // 끝 달은 여행이 시작하는 달로 채워져 있다.
  await expect(page.getByTestId('fund-until')).toHaveValue('2026-07');
  await page.getByTestId('fund-from').selectOption('2026-03');
  await page.getByTestId('fund-day').selectOption('10');
  // 오늘(10일)이 납입일이면 오늘도 센다.
  await expect(page.getByTestId('fund-count')).toHaveAttribute('data-count', '4');
  await page.getByTestId('fund-day').selectOption('11');
  await expect(page.getByTestId('fund-count')).toHaveAttribute('data-count', '3');
  await page.getByTestId('fund-day').selectOption('10');
  await saveFund(page);

  const rows = page.getByTestId('stats-saved').getByTestId('stats-fund-row');
  await expect(rows).toHaveAttribute('data-times', '4');
  await expect(rows).toContainText('지금까지 4번');
  await amountOf(page, 'stats-saved-total', 800_000);

  // 이번 달부터: 앞의 석 달은 그대로, 6월만 새 금액이다.
  await rows.click();
  await expect(page.getByTestId('fund-scope-now')).toHaveCount(0);
  await page.getByTestId('fund-amount').fill('300000');
  await expect(page.getByTestId('fund-scope-now')).toHaveAttribute('aria-pressed', 'true');
  await saveFund(page);
  await expect(rows).toHaveCount(2);
  await amountOf(page, 'stats-saved-total', 900_000);

  // 처음부터: 앞 석 달의 줄을 통째로 고친다. 이미 닫힌 줄이라 고를 것이 없다.
  await rows.filter({ hasText: '매월 200,000원' }).click();
  await page.getByTestId('fund-amount').fill('100000');
  await expect(page.getByTestId('fund-scope-now')).toHaveCount(0);
  await saveFund(page);
  await amountOf(page, 'stats-saved-total', 600_000);
});

test('쌓인 적립을 처음부터 고치면 지난달까지도 새 금액이다', async ({ page }) => {
  await openSeeded(page, {
    funds: [{ kind: 'save', amount: 200_000, monthly: { from: '2026-03', day: 10 } }],
  });
  await amountOf(page, 'stats-saved-total', 800_000);
  await page.getByTestId('stats-fund-row').click();
  await page.getByTestId('fund-amount').fill('300000');
  await page.getByTestId('fund-scope-all').click();
  await saveFund(page);
  await expect(page.getByTestId('stats-fund-row')).toHaveCount(1);
  await amountOf(page, 'stats-saved-total', 1_200_000);
});

test('카드 없는 지출은 내용이 있어야 적히고, 쓴 돈에 더해진다', async ({ page }) => {
  await openSeeded(page, { cards: CARDS });
  await page.getByTestId('stats-add-spend').click();
  await page.getByTestId('fund-amount').fill('60000');
  await expect(page.getByTestId('fund-save')).toBeDisabled();
  await page.getByTestId('fund-label').fill('여행자 보험');
  await saveFund(page);

  await amountOf(page, 'stats-direct', 60_000);
  await amountOf(page, 'stats-placed', 660_000);
  await amountOf(page, 'stats-spent-total', 750_000);
});

test('바꾼 돈은 더하지 않고, 따로 있던 돈은 모은 돈에 더한다', async ({ page }) => {
  await openSeeded(page, { cards: CARDS, funds: [{ kind: 'save', amount: 1_000_000 }] });

  await page.getByTestId('stats-add-exchange').click();
  await expect(page.getByTestId('fund-currency')).toHaveValue('JPY');
  await page.getByTestId('fund-received').fill('100000');
  await page.getByTestId('fund-amount').fill('912000');
  await expect(page.getByTestId('fund-rate')).toHaveText('1엔 = 9.12원');
  await saveFund(page);
  await amountOf(page, 'stats-saved-total', 1_000_000);
  await expect(page.getByTestId('stats-swapped')).toHaveText(
    '이 중 912,000원은 ¥100,000으로 바꿔 뒀어요',
  );

  // 지난 여행에서 남은 엔 — 원화 값은 몰라도 된다.
  await page.getByTestId('stats-add-exchange').click();
  await page.getByTestId('fund-received').fill('20000');
  await page.getByTestId('fund-source-separate').click();
  await page.getByTestId('fund-label').fill('남은 엔');
  await saveFund(page);
  await amountOf(page, 'stats-saved-total', 1_000_000);
  await expect(row(page, '남은 엔')).toContainText('원화 값을 적으면 모은 돈에 더해요');
  await expect(page.getByTestId('stats-exchange-total')).toContainText('¥120,000');

  await row(page, '남은 엔').click();
  await page.getByTestId('fund-amount').fill('180000');
  await saveFund(page);
  await amountOf(page, 'stats-saved-total', 1_180_000);
  // 모은 돈의 줄들을 더하면 합계가 나와야 한다.
  await amountOf(page, 'stats-separate', 180_000);
  await amountOf(page, 'stats-spent-total', 690_000);
});

test('떠난 뒤에는 바꿔 둔 돈을 말하지 않는다', async ({ page }) => {
  await openSeeded(page, {
    funds: [
      { kind: 'save', amount: 1_000_000 },
      { kind: 'exchange', amount: 912_000, received: 100_000, receivedCurrency: 'JPY' },
    ],
  });
  await expect(page.getByTestId('stats-swapped')).toBeVisible();
  await page.clock.setFixedTime(new Date('2026-07-03T10:00:00Z'));
  await page.reload();
  await expect(page.getByTestId('stats-trip-title')).toHaveText('오사카');
  await expect(page.getByTestId('stats-swapped')).toHaveCount(0);
});

test('환전 카드의 지출은 두 번 세어질 수 있다고 알려 준다', async ({ page }) => {
  await openSeeded(page, {
    cards: [{ id: 'k-fx', column: 'move', title: '엔화 환전', spent: 90_000 }],
  });
  const notice = page.getByTestId('stats-exchange-cards');
  await expect(notice).toContainText('쓴 돈으로 세고 있어요');
  await expect(notice.getByTestId('stats-card-row')).toHaveCount(1);
});

test('오늘보다 뒤인 돈은 예정으로 두었다가 그날부터 센다', async ({ page }) => {
  await openSeeded(page, { cards: CARDS, funds: [{ kind: 'save', amount: 1_000_000 }] });
  await page.getByTestId('stats-add-save').click();
  await page.getByTestId('fund-amount').fill('300000');
  await page.getByTestId('fund-label').fill('용돈');
  await page.getByTestId('fund-date').fill('2026-06-20');
  await expect(page.getByTestId('fund-planned')).toBeVisible();
  await saveFund(page);

  await expect(row(page, '용돈')).toHaveAttribute('data-planned', 'true');
  await expect(row(page, '용돈')).toContainText('예정');
  await amountOf(page, 'stats-saved-total', 1_000_000);

  await waitForPersisted(page, '용돈');
  await page.clock.setFixedTime(new Date('2026-06-20T10:00:00Z'));
  await page.reload();
  await expect(row(page, '용돈')).toHaveAttribute('data-planned', 'false');
  await amountOf(page, 'stats-saved-total', 1_300_000);
});

test('고친 뒤 닫으려 하면 묻고, 지운 줄은 되돌리면 그 사이에 적은 것과 함께 남는다', async ({
  page,
}) => {
  await openSeeded(page, { funds: [{ kind: 'save', amount: 500_000, label: '보너스' }] });

  await row(page, '보너스').click();
  await page.getByTestId('fund-label').fill('성과급');
  await page.getByTestId('sheet-close').click();
  await page.getByTestId('confirm-accept').click();
  await expect(row(page, '보너스')).toHaveCount(1);

  await row(page, '보너스').click();
  await page.getByTestId('fund-delete').click();
  await expect(page.getByTestId('undo-message')).toHaveText('모은 돈 「보너스」 삭제됨');
  await expect(page.getByTestId('stats-empty')).toBeVisible();

  // 되돌리기는 스냅샷이 아니다 — 그 사이에 적은 줄이 사라지지 않는다.
  await page.getByTestId('stats-empty-save').click();
  await page.getByTestId('fund-amount').fill('100000');
  await saveFund(page);
  await page.getByTestId('undo-action').click();
  await expect(row(page, '보너스')).toHaveCount(1);
  await expect(page.getByTestId('stats-fund-row')).toHaveCount(2);
  await amountOf(page, 'stats-saved-total', 600_000);
});

test('300줄이 차면 더 적을 수 없는 이유를 말한다', async ({ page }) => {
  await openSeeded(page, {
    funds: Array.from({ length: 300 }, () => ({ kind: 'save', amount: 1_000 })),
  });
  await page.getByTestId('stats-add-save').click();
  await page.getByTestId('fund-amount').fill('1000');
  await expect(page.getByTestId('fund-full')).toContainText('300개까지');
  await expect(page.getByTestId('fund-save')).toBeDisabled();
});

/* ------------------------------------------------------------------ *
 * 3. 두 기기
 * ------------------------------------------------------------------ */

test.describe('두 기기', () => {
  let api: MockApi;

  test.beforeAll(async () => {
    api = await startMockApi();
  });

  test.afterAll(async () => {
    await api.stop();
  });

  async function configureSync(page: Page): Promise<void> {
    await page.getByTestId('sync-chip').click();
    await page.getByTestId('sync-base-url').fill(api.baseUrl);
    await page.getByTestId('sync-token').fill(api.token);
    await page.getByTestId('sync-save').click();
    await expect(page.getByTestId('sync-notice')).toHaveText('저장했어요');
    await page.getByTestId('sheet-close').click();
    await expect(page.getByTestId('sync-settings')).toHaveCount(0);
  }

  async function syncNow(page: Page): Promise<void> {
    await page.getByTestId('sync-chip').click();
    await page.getByTestId('sync-now').click();
    await expect(page.getByTestId('sync-notice')).toHaveText('동기화했어요');
    await page.getByTestId('sheet-close').click();
    await expect(page.getByTestId('sync-settings')).toHaveCount(0);
  }

  test('둘이 같은 때 적은 줄이 둘 다 남는다', async ({ browser }) => {
    const { storageState } = test.info().project.use;
    const one = await browser.newContext({ storageState });
    const two = await browser.newContext({ storageState });
    const a = await one.newPage();
    const b = await two.newPage();

    try {
      await a.goto('/');
      await a.getByTestId('add-trip').click();
      await a.getByTestId('trip-title-input').fill('함께 모으기');
      await a.getByTestId('trip-submit').click();
      await a.getByTestId('trip-card').getByTestId('trip-open').click();
      await a.getByTestId('tab-stats').click();
      await configureSync(a);
      await expect.poll(() => api.version(), { timeout: 25_000 }).toBeGreaterThanOrEqual(1);

      await b.goto('/');
      await configureSync(b);
      await b.getByTestId('trip-card').getByTestId('trip-open').click();
      await b.getByTestId('tab-stats').click();

      // 서로의 것을 모르는 채로 한 줄씩.
      for (const [page, label] of [
        [a, '송의 돈'],
        [b, '호야의 돈'],
      ] as const) {
        await page.getByTestId('stats-empty-save').click();
        await page.getByTestId('fund-amount').fill('100000');
        await page.getByTestId('fund-label').fill(label);
        await saveFund(page);
      }
      await syncNow(a);
      await syncNow(b);
      await syncNow(a);

      for (const page of [a, b]) {
        await expect(page.getByTestId('stats-fund-row')).toHaveCount(2);
        await amountOf(page, 'stats-saved-total', 200_000);
      }
    } finally {
      await one.close();
      await two.close();
    }
  });
});

/* ------------------------------------------------------------------ *
 * 4. 폭
 * ------------------------------------------------------------------ */

const CROWDED: Seed = {
  title: '이름이 아주 긴 여행 오사카 교토 나라 고베 와카야마를 모두 도는 대가족 여행',
  cards: [
    ...CARDS,
    {
      id: 'k-long',
      column: 'stay',
      title: '띄어쓰기없이아주길게적은숙소이름오리엔탈스탠다드트윈조식포함환불불가특가',
      budget: 99_999_999,
      spent: 99_999_998,
      placed: true,
    },
  ],
  funds: [
    { kind: 'save', amount: 99_999_999, label: '할머니가 맛있는 것 사 먹으라고 주신 용돈 봉투' },
    { kind: 'save', amount: 300_000, label: '적금 만기', date: '2026-08-01' },
    { kind: 'save', amount: 200_000, monthly: { from: '2025-11', day: 31 }, by: 'hoyabom' },
    { kind: 'spend', amount: 99_999_999, label: '일행 모두의 포켓 와이파이와 유심과 로밍' },
    { kind: 'exchange', amount: 912_000, received: 100_000, receivedCurrency: 'JPY' },
    { kind: 'exchange', received: 99_999_999, receivedCurrency: 'VND', separate: true },
  ],
};

for (const width of [320, 360, 390]) {
  test(`${width}px — 내용이 많아도 넘치지 않고, 금액의 오른쪽 끝이 한 줄에 선다`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 740 });
    await openSeeded(page, CROWDED);
    for (const column of await page.getByTestId('stats-column-row').all()) await column.click();
    await page.getByTestId('stats-unplaced').click();
    await page.getByTestId('stats-upcoming-toggle').click();

    const layout = await page.getByTestId('view-stats').evaluate((view) => {
      const rows = [
        ...view.querySelectorAll<HTMLElement>(
          '[data-testid$="-row"]:not([data-testid="stats-graph-row"]), [data-testid="stats-placed"]',
        ),
      ];
      const bars = [...view.querySelectorAll<HTMLElement>('[data-testid="stats-graph-row"]')];
      return {
        scrollWidth: document.documentElement.scrollWidth,
        spills: [...view.querySelectorAll<HTMLElement>('*')].filter(
          (node) => node.getBoundingClientRect().right > innerWidth + 0.5,
        ).length,
        heights: rows.map((node) => node.getBoundingClientRect().height),
        amountEnds: [
          ...rows.map((node) => node.children[1]),
          ...bars.map((node) => node.firstElementChild!.lastElementChild!),
        ].map((node) => Math.round(node.getBoundingClientRect().right)),
      };
    });
    expect(layout.scrollWidth).toBeLessThanOrEqual(width);
    expect(layout.spills).toBe(0);
    expect(Math.min(...layout.heights)).toBeGreaterThanOrEqual(44);
    expect(new Set(layout.amountEnds).size).toBe(1);

    // 맨 아래 줄도 탭 바에 가려지지 않는다.
    await page.getByTestId('stats-exchange-total').scrollIntoViewIfNeeded();
    await page.mouse.move(width / 2, 300);
    await page.mouse.wheel(0, 10_000);
    const bar = (await page.getByTestId('tab-bar').boundingBox())!;
    await expect
      .poll(async () => {
        const last = (await page.getByTestId('stats-exchange').boundingBox())!;
        return last.y + last.height;
      })
      .toBeLessThanOrEqual(bar.y);

    // 시트도 폭 안에 들고, 낮은 화면에서도 저장 단추에 닿는다.
    await page.getByTestId('stats-add-exchange').click();
    await page.setViewportSize({ width, height: 340 });
    const sheet = page.getByTestId('fund-sheet');
    expect(await sheet.evaluate((node) => node.scrollWidth - node.clientWidth)).toBe(0);
    await expect(page.getByTestId('fund-save')).toBeInViewport({ ratio: 1 });
  });
}

test('1024px — 동기화와 AI를 켜고 배지가 붙어도 탭 이름이 잘리지 않는다', async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 768 });
  await page.route('**/ai.php**', (route) =>
    route.fulfill({ json: { ok: true, ai: true } }),
  );
  await page.route('**/data.php**', (route) =>
    route.fulfill({ status: 404, json: { error: 'not found' } }),
  );
  await page.addInitScript(() => {
    localStorage.setItem('trip-board/ai', JSON.stringify({ enabled: true }));
    localStorage.setItem(
      'trip-board/sync-settings',
      JSON.stringify({ baseUrl: 'http://127.0.0.1:59999/api', token: 'stats' }),
    );
  });
  await openSeeded(page, { cards: CARDS, memos: 12 });
  await expect(page.getByTestId('ai-ask-open')).toBeVisible();
  await expect(page.getByTestId('memo-tab-badge')).toHaveText('9+');

  // 문서의 scrollWidth로는 잡히지 않는다 — 이름은 넘치지 않고 「여…」로 줄어든다.
  const names = await page
    .getByTestId('tab-bar')
    .getByRole('tab')
    .evaluateAll((tabs) =>
      tabs.map((tab) => {
        const name = tab.querySelector('span.truncate')!;
        return { text: name.textContent, cut: name.scrollWidth > name.clientWidth };
      }),
    );
  expect(names).toHaveLength(7);
  expect(names.filter((name) => name.cut)).toEqual([]);
});
