import { expect, test, type Page } from '@playwright/test';
import { startMockApi, type MockApi } from './mock-api';

/**
 * 사용성 점검에서 나온 것들 (M59) — 쓰던 것이 말없이 사라지지 않는다.
 *
 * 흰 화면이 된 일정 탭, 저장하지 않고 닫힌 시트, 한 번 실패하고 멈춘 저장,
 * 동행의 수정을 되돌려 놓던 저장, 잡은 자리만큼 늦게 떨어지던 끌기.
 */

const PX_PER_MIN = 0.9;

let api: MockApi;
test.beforeAll(async () => {
  api = await startMockApi();
});
test.afterAll(async () => {
  await api.stop();
});
test.beforeEach(() => {
  api.reset();
});

async function createTrip(page: Page, title: string, open = true): Promise<void> {
  await page.getByTestId('add-trip').click();
  await page.getByTestId('trip-title-input').fill(title);
  await page.getByTestId('trip-submit').click();
  await expect(page.getByTestId('trip-form')).toHaveCount(0);
  if (!open) return;
  await page.getByTestId('trip-card').filter({ hasText: title }).getByTestId('trip-open').click();
  await expect(page).toHaveURL(/#\/board$/);
}

async function addCard(page: Page, title: string): Promise<void> {
  await page.getByTestId('board-column').first().getByTestId('add-card').click();
  await page.getByTestId('card-title-input').fill(title);
  await page.getByTestId('card-submit').click();
  await expect(page.getByTestId('card-form')).toHaveCount(0);
}

const card = (page: Page, title: string) =>
  page.getByTestId('board-card').filter({ hasText: title });

async function configureSync(page: Page): Promise<void> {
  await page.getByTestId('sync-chip').click();
  await page.getByTestId('sync-base-url').fill(api.baseUrl);
  await page.getByTestId('sync-token').fill(api.token);
  await page.getByTestId('sync-save').click();
  await expect(page.getByTestId('sync-notice')).toHaveText('저장했어요');
  await page.getByTestId('sheet-close').click();
  await expect(page.getByTestId('sync-chip')).toHaveAttribute('data-status', 'idle');
}

const pollNow = (page: Page): Promise<void> =>
  page.evaluate(() =>
    (window as unknown as { __tripBoardPollNow: () => Promise<void> }).__tripBoardPollNow(),
  );

/**
 * Waits until the workspace blob actually sitting in IndexedDB mentions
 * `needle`, so a `reload()` cannot race the persist middleware's write.
 */
async function waitForPersisted(page: Page, needle: string): Promise<void> {
  await expect
    .poll(
      () =>
        page.evaluate(
          (key) =>
            new Promise<string>((resolve) => {
              const request = indexedDB.open('trip-board');
              request.onerror = () => resolve('');
              request.onsuccess = () => {
                try {
                  const read = request.result
                    .transaction('state', 'readonly')
                    .objectStore('state')
                    .get(key);
                  read.onsuccess = () =>
                    resolve(typeof read.result === 'string' ? read.result : '');
                  read.onerror = () => resolve('');
                } catch {
                  resolve('');
                }
              };
            }),
          'trip-board/workspace',
        ),
      { timeout: 5_000 },
    )
    .toContain(needle);
}

test('여행을 고르지 않고 일정 탭에 들어가 여행을 골라도 화면이 선다', async ({ page }) => {
  await page.goto('/');
  await createTrip(page, '교토', false);
  // 동기화로 여행만 막 들어온 기기 — 고른 여행이 아직 없다.
  await waitForPersisted(page, '교토');
  await page.evaluate(() => localStorage.removeItem('trip-board/ui'));
  await page.reload();
  await page.getByTestId('tab-timeline').click();
  await page.getByTestId('timeline-trip-option').filter({ hasText: '교토' }).click();
  await expect(page.getByTestId('timeline-add-day-empty')).toBeVisible();
  await expect(page.getByTestId('view-error')).toHaveCount(0);
});

test('쓰던 카드는 묻지 않고 버려지지 않는다 — 뒤로 가기에서도', async ({ page }) => {
  // 안드로이드의 뒤로 가기는 브라우저가 CloseWatcher로 알려 준다. 그 신호를 흉내 낸다.
  await page.addInitScript(() => {
    const Native = (window as unknown as { CloseWatcher: new () => { requestClose: () => void } })
      .CloseWatcher;
    Object.assign(window, {
      CloseWatcher: class extends Native {
        constructor() {
          super();
          Object.assign(window, { __back: () => this.requestClose() });
        }
      },
    });
  });
  const back = () =>
    page.evaluate(() => (window as unknown as { __back: () => void }).__back());

  await page.goto('/');
  await createTrip(page, '교토');
  await page.getByTestId('board-column').first().getByTestId('add-card').click();

  // 아무것도 쓰지 않았으면 그냥 닫힌다.
  await back();
  await expect(page.getByTestId('card-form')).toHaveCount(0);

  await page.getByTestId('board-column').first().getByTestId('add-card').click();
  await page.getByTestId('card-title-input').fill('기요미즈데라');
  await back();
  await expect(page.getByTestId('sheet-discard')).toBeVisible();
  await back();
  await expect(page.getByTestId('sheet-discard')).toHaveCount(0);
  await expect(page.getByTestId('card-title-input')).toHaveValue('기요미즈데라');
  await expect(page).toHaveURL(/#\/board$/);

  await page.keyboard.press('Escape');
  await page.getByTestId('confirm-accept').click();
  await expect(page.getByTestId('card-form')).toHaveCount(0);
  await expect(card(page, '기요미즈데라')).toHaveCount(0);
});

test('「저장」은 등록하지 않은 코멘트와 지출도 함께 담는다', async ({ page }) => {
  await page.goto('/');
  await createTrip(page, '교토');
  await addCard(page, '니시키 시장');
  await card(page, '니시키 시장').click();
  await page.getByTestId('card-comment-input').fill('두 시 전에 가기');
  await page.getByTestId('card-expense-amount-input').fill('3200');
  await page.getByTestId('card-submit').click();
  await expect(page.getByTestId('card-form')).toHaveCount(0);

  await card(page, '니시키 시장').click();
  await expect(page.getByTestId('card-comment-row')).toContainText('두 시 전에 가기');
  await expect(page.getByTestId('card-expense-row')).toContainText('3,200');
});

test('블록의 아래쪽을 잡아 한 시간 내리면 한 시간만 내려간다', async ({ page }) => {
  await page.goto('/');
  await createTrip(page, '교토');
  await addCard(page, '은각사');
  await page.getByTestId('tab-timeline').click();
  await page.getByTestId('timeline-add-day-empty').click();
  const rail = page.getByTestId('board-card').filter({ hasText: '은각사' });
  await rail.click();
  await page.getByTestId('schedule-duration-plus').click({ clickCount: 4 });
  await page.getByTestId('schedule-submit').click();

  const entry = page.getByTestId('timeline-entry');
  await expect(entry).toHaveAttribute('data-start-min', '600');
  await expect(entry).toHaveAttribute('data-duration-min', '120');
  const box = await entry.boundingBox();
  if (!box) throw new Error('블록이 없어요');
  const x = box.x + 30;
  const y = box.y + box.height - 24;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x, y + 20, { steps: 4 });
  await page.mouse.move(x, y + 60 * PX_PER_MIN, { steps: 6 });
  // 끌려가는 블록은 내려앉을 시각을 달고 다닌다.
  await expect(page.getByTestId('entry-ghost')).toContainText('11:00');
  await page.mouse.up();
  await expect(entry).toHaveAttribute('data-start-min', '660');
});

test('시각은 누르고 있으면 이어서 넘어간다', async ({ page }) => {
  await page.goto('/');
  await createTrip(page, '교토');
  await addCard(page, '은각사');
  await page.getByTestId('tab-timeline').click();
  await page.getByTestId('timeline-add-day-empty').click();
  await page.getByTestId('board-card').filter({ hasText: '은각사' }).click();
  await page.getByTestId('schedule-start-plus').hover();
  await page.mouse.down();
  await page.waitForTimeout(1_000);
  await page.mouse.up();
  const stopped = await page.getByTestId('schedule-start-value').textContent();
  expect((stopped ?? '') >= '10:45').toBe(true);
  await page.waitForTimeout(300);
  await expect(page.getByTestId('schedule-start-value')).toHaveText(stopped ?? '');
});

test('한 번 실패한 저장은 다음 확인 때 다시 올라간다', async ({ page }) => {
  await page.goto('/');
  await configureSync(page);
  await page.route('**/data.php', (route) =>
    route.request().method() === 'GET' ? route.continue() : route.abort(),
  );
  await createTrip(page, '교토');
  await expect(page.getByTestId('unsent-banner')).toBeVisible({ timeout: 15_000 });

  await page.unroute('**/data.php');
  await pollNow(page);
  await expect(page.getByTestId('sync-chip')).toHaveAttribute('data-status', 'idle');
  await expect(page.getByTestId('unsent-banner')).toHaveCount(0);
  expect(JSON.stringify(api.data())).toContain('교토');
});

test('내가 고친 칸만 저장된다 — 그사이 동행이 고친 예산은 그대로', async ({ page, browser }) => {
  // 두 기기가 저장(디바운스 4초)을 세 번 주고받는다.
  test.slow();
  await page.goto('/');
  await configureSync(page);
  await createTrip(page, '교토');
  await addCard(page, '은각사');
  await expect.poll(() => JSON.stringify(api.data()), { timeout: 15_000 }).toContain('은각사');

  const context = await browser.newContext({ storageState: test.info().project.use.storageState });
  const partner = await context.newPage();
  await partner.goto('/');
  await configureSync(partner);
  await partner.getByTestId('trip-card').getByTestId('trip-open').click();

  // 나는 시트를 열어 둔 채고, 동행은 예산을 적어 올린다.
  await card(page, '은각사').click();
  await card(partner, '은각사').click();
  await partner.getByTestId('card-budget-input').fill('5000');
  await partner.getByTestId('card-submit').click();
  await expect.poll(() => JSON.stringify(api.data()), { timeout: 15_000 }).toContain('5000');
  await pollNow(page);

  await page.getByTestId('card-title-input').fill('은각사 아침');
  await page.getByTestId('card-submit').click();
  await card(page, '은각사 아침').click();
  await expect(page.getByTestId('card-budget-input')).toHaveValue('5000');
  await page.getByTestId('sheet-close').click();

  // 이번에는 고치는 사이 동행이 카드를 지운다. 쓴 것은 새 카드로 남는다.
  await expect
    .poll(() => JSON.stringify(api.data()), { timeout: 15_000 })
    .toContain('은각사 아침');
  await pollNow(partner);
  await card(page, '은각사').click();
  await page.getByTestId('card-memo-input').fill('입장료 500엔');
  await card(partner, '은각사').click();
  await partner.getByTestId('card-delete').click();
  await expect
    .poll(() => JSON.stringify(api.data()), { timeout: 15_000 })
    .not.toContain('"title":"은각사 아침"');
  await pollNow(page);
  await page.getByTestId('card-submit').click();
  await expect(page.getByTestId('undo-message')).toContainText('새로 담았어요');
  await expect(card(page, '은각사 아침')).toHaveCount(1);
  await context.close();
});
