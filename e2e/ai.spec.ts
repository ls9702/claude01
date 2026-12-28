import { expect, test, type Page } from '@playwright/test';
import { startMockApi, type MockApi } from './mock-api';

/**
 * AI 도우미, end to end, against the canned stand-in in `mock-api.ts`.
 *
 * The point of these tests is the **gate**, not the model: three separate
 * conditions have to line up before a single ✨ appears, and the failure mode
 * that matters is an AI button showing up on a build that cannot run it (the
 * GitHub Pages copy has no server at all). So the first test asserts absence,
 * loudly, and the rest walk the happy path once the gate is open.
 */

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

/** Points the device at the mock server through the settings sheet. */
async function configureSync(page: Page): Promise<void> {
  await page.getByTestId('sync-chip').click();
  await expect(page.getByTestId('sync-settings')).toBeVisible();
  await page.getByTestId('sync-base-url').fill(api.baseUrl);
  await page.getByTestId('sync-token').fill(api.token);
  await page.getByTestId('sync-save').click();
  await expect(page.getByTestId('sync-notice')).toHaveText('저장했어요');
  await page.getByTestId('sheet-close').click();
  await expect(page.getByTestId('sync-settings')).toHaveCount(0);
}

/** Flips 「AI 도우미」 on and waits for the status line to say it is ready. */
async function enableAi(page: Page): Promise<void> {
  await page.getByTestId('sync-chip').click();
  await expect(page.getByTestId('sync-settings')).toBeVisible();
  await expect(page.getByTestId('ai-toggle')).toHaveAttribute('data-on', 'false');
  await page.getByTestId('ai-toggle').click();
  await expect(page.getByTestId('ai-toggle')).toHaveAttribute('data-on', 'true');
  await expect(page.getByTestId('ai-status')).toHaveAttribute('data-state', 'ready');
  await expect(page.getByTestId('ai-status')).toHaveText('사용 준비 완료');
  await page.getByTestId('sheet-close').click();
  await expect(page.getByTestId('sync-settings')).toHaveCount(0);
}

async function createTrip(page: Page, title: string): Promise<void> {
  await page.getByTestId('add-trip').click();
  await page.getByTestId('trip-title-input').fill(title);
  await page.getByTestId('trip-submit').click();
  await expect(page.getByTestId('trip-form')).toHaveCount(0);
  await page.getByTestId('trip-card').filter({ hasText: title }).getByTestId('trip-open').click();
  await expect(page).toHaveURL(/#\/board$/);
}

test('토글이 꺼져 있으면 AI 버튼이 어디에도 없다', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByTestId('tab-bar')).toBeVisible();

  await createTrip(page, '오사카');
  await configureSync(page);

  // Sync is configured and the server *does* have a key — the toggle alone is
  // holding the gate shut, and that has to be enough.
  await expect(page.getByTestId('ai-suggest-open')).toHaveCount(0);
  await expect(page.getByTestId('ai-ask-open')).toHaveCount(0);

  await page.getByTestId('tab-timeline').click();
  await expect(page.getByTestId('view-timeline')).toBeVisible();
  await expect(page.getByTestId('ai-review-open')).toHaveCount(0);

  // And the settings line says what turning it on would do.
  await page.getByTestId('sync-chip').click();
  await expect(page.getByTestId('ai-status')).toHaveAttribute('data-state', 'off');
  await expect(page.getByTestId('ai-status')).toHaveText(
    'AI 기능을 켜면 보드·일정에 AI 버튼이 나타나요',
  );
});

test('동기화가 없으면 켜도 쓸 수 없다고 말한다', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByTestId('tab-bar')).toBeVisible();

  await page.getByTestId('sync-chip').click();
  await page.getByTestId('ai-toggle').click();

  await expect(page.getByTestId('ai-status')).toHaveAttribute('data-state', 'unconfigured');
  await expect(page.getByTestId('ai-status')).toHaveText('서버에 연결하면 쓸 수 있어요');

  await page.getByTestId('sheet-close').click();
  await expect(page.getByTestId('ai-ask-open')).toHaveCount(0);
});

test('서버에 키가 없으면 그렇다고 말한다', async ({ page }) => {
  api.setAiAvailable(false);

  await page.goto('/');
  await expect(page.getByTestId('tab-bar')).toBeVisible();
  await createTrip(page, '삿포로');
  await configureSync(page);

  await page.getByTestId('sync-chip').click();
  await page.getByTestId('ai-toggle').click();

  await expect(page.getByTestId('ai-status')).toHaveAttribute('data-state', 'no-key');
  await expect(page.getByTestId('ai-status')).toHaveText('서버에 AI 키가 설정되지 않았어요');

  await page.getByTestId('sheet-close').click();
  await expect(page.getByTestId('ai-suggest-open')).toHaveCount(0);
});

test('추천을 받아 카드를 보드에 올린다', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByTestId('tab-bar')).toBeVisible();

  await createTrip(page, '오사카');
  await configureSync(page);
  await enableAi(page);

  // The gate is open, so the board grows a ✨.
  await expect(page.getByTestId('ai-suggest-open')).toBeVisible();
  await page.getByTestId('ai-suggest-open').click();
  await expect(page.getByTestId('ai-suggest')).toBeVisible();

  await page.getByTestId('ai-suggest-wish').fill('라멘과 건담을 좋아해요');
  await page.getByTestId('ai-suggest-run').click();

  await expect(page.getByTestId('ai-suggestion')).toHaveCount(3);
  await expect(page.getByTestId('ai-suggestion').first()).toContainText('이치란 라멘 도톤보리');

  // The wish and the board context actually reached the proxy.
  const [call] = api.aiCalls();
  expect(call.kind).toBe('suggest');
  expect(call.prompt).toContain('라멘과 건담을 좋아해요');
  expect(call.prompt).toContain('🍽️ 식사');
  expect(call.schema).toBeTruthy();
  expect(call.grounding).toBeUndefined();

  // `식사` is one of the seeded columns, so the chip names it rather than
  // falling back — that match is the whole reason columnName exists.
  await expect(
    page.getByTestId('ai-suggestion').first().getByTestId('ai-suggestion-column'),
  ).toContainText('식사');

  await page.getByTestId('ai-suggestion-add').first().click();
  await expect(page.getByTestId('ai-suggestion-add').first()).toHaveText('추가됨');
  await expect(page.getByTestId('ai-suggestion-add').first()).toBeDisabled();

  await page.getByTestId('sheet-close').click();
  await expect(page.getByTestId('ai-suggest')).toHaveCount(0);

  const eatColumn = page.getByTestId('board-column').filter({ hasText: '식사' }).first();
  await expect(eatColumn.getByTestId('board-card').filter({ hasText: '이치란 라멘 도톤보리' })).toHaveCount(1);
});

test('「모두 추가」는 칸을 못 찾은 제안도 첫 칸에 넣는다', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByTestId('tab-bar')).toBeVisible();

  await createTrip(page, '오사카');
  await configureSync(page);
  await enableAi(page);

  await page.getByTestId('ai-suggest-open').click();
  await page.getByTestId('ai-suggest-run').click();
  await expect(page.getByTestId('ai-suggestion')).toHaveCount(3);

  await page.getByTestId('ai-suggest-add-all').click();
  await expect(page.getByTestId('ai-suggestion-add').nth(2)).toHaveText('추가됨');
  await page.getByTestId('sheet-close').click();

  await expect(page.getByTestId('board-card')).toHaveCount(3);
  // `없는칸` matches nothing, so it lands in the first column (이동수단)
  // rather than being silently dropped.
  await expect(
    page.getByTestId('board-column').first().getByTestId('board-card').filter({ hasText: '야시장 구경' }),
  ).toHaveCount(1);
});

/** 보드에서 AI 대화를 연다 — 동기화와 AI를 켠 여행 하나를 만들고. */
async function openChat(page: Page): Promise<void> {
  await page.goto('/');
  await expect(page.getByTestId('tab-bar')).toBeVisible();
  await createTrip(page, '오사카');
  await configureSync(page);
  await enableAi(page);
  await page.getByTestId('ai-ask-open').click();
  await expect(page.getByTestId('ai-chat')).toBeVisible();
}

async function ask(page: Page, text: string): Promise<void> {
  await page.getByTestId('ai-chat-input').fill(text);
  await page.getByTestId('ai-chat-send').click();
}

const answers = (page: Page) => page.locator('[data-testid="ai-chat-message"][data-role="assistant"]');

test('대화는 답과 출처를 보여주고, 닫았다 열어도 이어진다', async ({ page }) => {
  await openChat(page);
  await expect(page.getByTestId('ai-chat-empty')).toBeVisible();

  await ask(page, '비 오는 날 어디 가요?');
  await expect(answers(page)).toHaveCount(1);
  await expect(answers(page)).toContainText('우메다 스카이빌딩을 추천해요');
  // 별표는 굵은 글씨가 되고, 줄 앞의 하이픈은 목록이 된다.
  await expect(answers(page).locator('strong')).toHaveText('우메다 스카이빌딩');
  await expect(answers(page).locator('ul').first().locator('li')).toHaveCount(2);

  await expect(page.getByTestId('ai-chat-citation')).toHaveCount(2);
  const first = page.getByTestId('ai-chat-citation').first();
  await expect(first).toHaveAttribute('href', 'https://osaka-info.jp/');
  await expect(first).toHaveAttribute('rel', /noopener/);

  // 질문과 여행 자료는 따로 간다 — 저장되는 것은 질문뿐이다.
  const [call] = api.chatCalls();
  expect(call.text).toBe('비 오는 날 어디 가요?');
  expect(call.context).toContain('여행: 오사카');

  await expect(page.getByTestId('ai-chat-input')).toHaveValue('');
  await ask(page, '환전은요?');
  await expect(answers(page)).toHaveCount(2);

  // 다시 열면 지난 대화의 목록이 먼저다.
  await page.getByTestId('sheet-close').click();
  await page.getByTestId('ai-ask-open').click();
  await expect(page.getByTestId('ai-chat-row')).toHaveCount(1);
  await expect(answers(page)).toHaveCount(0);
  await page.getByTestId('ai-chat-open').click();
  await expect(answers(page)).toHaveCount(2);

  // 뒤로 가기(여기서는 Escape)도 한 층씩이다: 대화 → 목록 → 닫힘.
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('ai-chat-row')).toHaveCount(1);
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('ai-chat')).toHaveCount(0);
});

test('대화는 사람마다 따로고, 새로 만들고 지울 수 있다', async ({ page }) => {
  await openChat(page);
  await ask(page, '비 오는 날 어디 가요?');
  await expect(answers(page)).toHaveCount(1);
  await page.getByTestId('ai-chat-new').click();
  await expect(page.getByTestId('ai-chat-empty')).toBeVisible();
  await ask(page, '환전은 어디서 해요?');
  await expect(answers(page)).toHaveCount(1);

  await page.getByTestId('ai-chat-list-toggle').click();
  await expect(page.getByTestId('ai-chat-row')).toHaveCount(2);
  await page.getByTestId('ai-chat-row').filter({ hasText: '환전' }).getByTestId('ai-chat-delete').click();
  await page.getByTestId('ai-chat-delete-confirm').getByRole('button', { name: '지우기' }).click();
  await expect(page.getByTestId('ai-chat-row')).toHaveCount(1);
  await page.getByTestId('ai-chat-open').click();
  await expect(answers(page)).toContainText('우메다');
  await page.getByTestId('sheet-close').click();

  // 다른 사람으로 바꾸면 빈 대화에서 시작한다.
  await page.getByTestId('sync-chip').click();
  await page.getByTestId('profile-switch').click();
  await page.getByTestId('profile-option').last().click();
  await page.getByTestId('sheet-close').click();
  await page.getByTestId('ai-ask-open').click();
  await expect(page.getByTestId('ai-chat-empty')).toBeVisible();
  await ask(page, '안녕');
  await expect(answers(page)).toHaveCount(1);
  expect(new Set(api.chatCalls().map((call) => call.profile)).size).toBe(2);
});

test('답을 쓰는 중에 멈출 수 있다', async ({ page }) => {
  await openChat(page);
  api.holdChat();
  await ask(page, '비 오는 날 어디 가요?');
  await expect(page.getByTestId('ai-chat-live')).toContainText('비 오는');
  await page.getByTestId('ai-chat-stop').click();
  await expect(answers(page)).toContainText('여기서 멈췄어요');
  await expect(page.getByTestId('ai-chat-send')).toBeVisible();
});

test('연결이 끊겨도 서버가 마저 쓴 답을 받는다', async ({ page }) => {
  await openChat(page);
  api.holdChat(true);
  await ask(page, '비 오는 날 어디 가요?');
  await expect(page.getByTestId('ai-chat-live')).toContainText('비 오는');
  // 끊긴 뒤에는 흘러오던 글 대신, 서버가 마저 쓰기를 기다리는 말이 선다.
  await expect(page.getByTestId('ai-chat-live')).toHaveCount(0);
  await expect(page.getByTestId('ai-chat-status')).toHaveText('답을 쓰고 있어요…');
  api.releaseChat();
  await expect(answers(page)).toContainText('우메다 스카이빌딩', { timeout: 10_000 });
  await expect(page.getByTestId('ai-chat-error')).toHaveCount(0);
  expect(api.chatCalls()).toHaveLength(1);
});

test('전파가 한동안 없어도 기다렸다가 답을 받는다', async ({ page, context }) => {
  await openChat(page);
  api.holdChat(true);
  await ask(page, '비 오는 날 어디 가요?');
  await expect(page.getByTestId('ai-chat-live')).toContainText('비 오는');
  await context.setOffline(true);
  await expect(page.getByTestId('ai-chat-live')).toHaveCount(0);
  api.releaseChat();
  // 한 번 되묻고 실패할 만큼(3초) 끊겨 있다.
  await page.waitForTimeout(3500);
  await expect(page.getByTestId('ai-chat-status')).toHaveText('답을 쓰고 있어요…');
  await expect(page.getByTestId('ai-chat-error')).toHaveCount(0);
  await context.setOffline(false);
  await expect(answers(page)).toContainText('우메다 스카이빌딩', { timeout: 10_000 });
});

test('쓰는 중인 대화도 목록에 서고, 그동안 다른 질문은 기다려 달라고 한다', async ({ page }) => {
  await openChat(page);
  api.holdChat();
  await ask(page, '비 오는 날 어디 가요?');
  await expect(page.getByTestId('ai-chat-live')).toContainText('비 오는');
  await page.getByTestId('ai-chat-list-toggle').click();
  await expect(page.getByTestId('ai-chat-row')).toHaveCount(1);

  await page.getByTestId('ai-chat-new').click();
  await ask(page, '환전은요?');
  await expect(page.getByTestId('ai-chat-error')).toContainText('앞의 답을 쓰고 있어요');
  await expect(page.getByTestId('ai-chat-input')).toHaveValue('환전은요?');
});

test('보내지 못한 말은 입력칸으로 돌아온다', async ({ page }) => {
  await openChat(page);
  api.setChatRefusal('오늘 쓸 수 있는 만큼 다 물어봤어요. 내일 다시 물어봐 주세요.');
  await ask(page, '환전은요?');
  await expect(page.getByTestId('ai-chat-error')).toContainText('내일 다시');
  await expect(page.getByTestId('ai-chat-input')).toHaveValue('환전은요?');
  await expect(page.getByTestId('ai-chat-message')).toHaveCount(0);
});

test('답을 받지 못한 질문도 입력칸으로 돌아오고, 다시 물을 수 있다', async ({ page }) => {
  await openChat(page);
  api.setChatFailure('AI가 지금 붐벼요. 잠시 뒤에 다시 물어봐 주세요.');
  await ask(page, '비 오는 날엔?');
  await expect(page.getByTestId('ai-chat-error')).toContainText('붐벼요');
  await expect(page.getByTestId('ai-chat-input')).toHaveValue('비 오는 날엔?');
  await expect(page.getByTestId('ai-chat-message')).toHaveCount(0);

  api.setChatFailure(null);
  await page.getByTestId('ai-chat-send').click();
  await expect(page.getByTestId('ai-chat-message')).toHaveCount(2);
  await expect(page.getByTestId('ai-chat-error')).toHaveCount(0);
});

test('대화에서 내민 카드를 보드에 담는다', async ({ page }) => {
  await openChat(page);
  await ask(page, '맛집 몇 개 담아 줘');
  await expect(page.getByTestId('ai-suggestion')).toHaveCount(3);
  await page.getByTestId('ai-suggestion-add').first().click();
  await expect(page.getByTestId('ai-suggestion-add').first()).toHaveText('추가됨');

  // 「추가됨」은 보드가 아는 사실이라 다시 열어도 그대로다.
  await page.getByTestId('sheet-close').click();
  await expect(page.getByTestId('board-card').filter({ hasText: '이치란 라멘 도톤보리' })).toHaveCount(1);
  await page.getByTestId('ai-ask-open').click();
  await page.getByTestId('ai-chat-open').click();
  await expect(page.getByTestId('ai-suggestion-add').first()).toBeDisabled();
});

test('이미 낸 돈은 예산이 아니라 지출로 담기고, 있던 카드에는 지출만 적힌다', async ({ page }) => {
  await openChat(page);
  await ask(page, '숙소는 이미 결제했어');
  const rows = page.getByTestId('ai-suggestion');
  await expect(rows).toHaveCount(2);
  await expect(rows.first().getByTestId('ai-suggestion-paid')).toHaveText('낸 돈 311,792원');
  await expect(rows.nth(1)).toContainText('예산 8,354원');
  await expect(rows.nth(1).getByTestId('ai-suggestion-column')).toHaveText('할 일');

  const add = page.getByTestId('ai-suggestion-add').first();
  await add.click();
  await expect(add).toHaveText('추가됨');
  await page.getByTestId('sheet-close').click();

  const card = page.getByTestId('board-card').filter({ hasText: '해자 호텔' });
  await expect(card.getByTestId('card-chip-spent')).toContainText('311,792원');
  await expect(card.getByTestId('card-chip-budget')).toHaveCount(0);

  // 지출을 지우면 카드는 있고 낸 돈만 없다. 다시 눌러도 카드가 둘이 되지 않는다.
  await card.click();
  await expect(page.getByTestId('card-expense-row')).toContainText('사전 결제');
  await page.getByTestId('card-expense-remove').click();
  await page.getByTestId('sheet-close').click();
  await page.getByTestId('ai-ask-open').click();
  await page.getByTestId('ai-chat-open').click();
  await expect(add).toHaveText('지출 기록');
  await add.click();
  await expect(add).toHaveText('추가됨');
  await page.getByTestId('sheet-close').click();
  await expect(card).toHaveCount(1);
  await expect(card.getByTestId('card-chip-spent')).toContainText('311,792원');
});

test('일정에 카드가 있어야 AI 검토가 나타난다', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByTestId('tab-bar')).toBeVisible();

  await createTrip(page, '오사카');
  await configureSync(page);
  await enableAi(page);

  // A card on the board, then a day, then the card onto the day.
  await page.getByTestId('board-column').nth(4).getByTestId('add-card').click();
  await page.getByTestId('card-title-input').fill('유니버설');
  await page.getByTestId('card-submit').click();
  await expect(page.getByTestId('card-form')).toHaveCount(0);

  await page.getByTestId('tab-timeline').click();
  await expect(page.getByTestId('view-timeline')).toBeVisible();

  // An empty sheet has nothing to review, so the button is not there yet.
  await expect(page.getByTestId('ai-review-open')).toHaveCount(0);

  await page.getByTestId('timeline-add-day-empty').click();
  await expect(page.getByTestId('timeline-day')).toHaveCount(1);
  await expect(page.getByTestId('ai-review-open')).toHaveCount(0);

  await page.getByTestId('tab-board').click();
  await page.getByTestId('board-card').filter({ hasText: '유니버설' }).first().click();
  await expect(page.getByTestId('card-form')).toBeVisible();
  await page.getByTestId('card-schedule').click();
  await expect(page.getByTestId('schedule-sheet')).toBeVisible();
  await page.getByTestId('schedule-submit').click();
  await expect(page.getByTestId('schedule-sheet')).toHaveCount(0);

  await page.getByTestId('tab-timeline').click();
  await expect(page.getByTestId('ai-review-open')).toBeVisible();

  await page.getByTestId('ai-review-open').click();
  // 검토는 새 대화의 첫 질문이다 — 답을 읽고 바로 이어서 물을 수 있다.
  await expect(page.getByTestId('ai-chat')).toBeVisible();
  await expect(page.getByTestId('ai-chat-message').first()).toContainText('일정을 검토해 주세요');
  await expect(answers(page).locator('li')).toHaveCount(2);

  const [review] = api.chatCalls();
  expect(review.context).toContain('[지금 보고 있는 일정표]');
  expect(review.context).toContain('유니버설');
  await ask(page, '환전은요?');
  await expect(answers(page)).toHaveCount(2);
});
