import { expect, test, type Page } from '@playwright/test';
import { startMockApi, type MockApi } from './mock-api';

/**
 * 셋 이상의 일행 (M61).
 *
 * 자리는 여덟 개로 정해져 있고 누가 앉았는지는 여행마다 관리자가 정한다. 여기서 볼
 * 것은 그 이름이 고르는 화면·메모·설정까지 이어지는가, 그리고 빠진 사람이 남긴 글이
 * 주인을 잃지 않는가다.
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

async function connect(page: Page): Promise<void> {
  await page.goto('/');
  await page.getByTestId('sync-chip').click();
  await page.getByTestId('sync-base-url').fill(api.baseUrl);
  await page.getByTestId('sync-token').fill(api.token);
  await page.getByTestId('sync-save').click();
  await expect(page.getByTestId('sync-notice')).toHaveText('저장했어요');
  await page.getByTestId('sheet-close').click();
  await expect(page.getByTestId('sync-chip')).toHaveAttribute('data-status', 'idle');
}

/** 설정 → 관리자 → 그 여행의 줄을 펼친다. */
async function openPeople(page: Page, session = 'default'): Promise<void> {
  await page.getByTestId('sync-chip').click();
  await page.getByTestId('admin-open').click();
  const gate = page.getByTestId('admin-token-input');
  await expect(gate.or(page.getByTestId('admin-usage')).first()).toBeVisible();
  if ((await gate.count()) > 0) {
    await gate.fill(api.adminToken);
    await page.getByTestId('admin-token-submit').click();
  }
  await page.locator(`[data-testid="admin-session-row"][data-id="${session}"]`).getByTestId('admin-row-expand').click();
  await expect(page.getByTestId('admin-row-panel')).toBeVisible();
}

async function closeSheets(page: Page): Promise<void> {
  for (let left = await page.getByTestId('sheet-close').count(); left > 0; left -= 1) {
    await page.getByTestId('sheet-close').last().click();
    await expect(page.getByTestId('sheet-close')).toHaveCount(left - 1);
  }
}

/** 설정에서 사람을 바꾼다. 고를 수 있던 이름들을 돌려준다. */
async function become(page: Page, profile: string): Promise<string[]> {
  await page.getByTestId('sync-chip').click();
  await page.getByTestId('profile-switch').click();
  const ids = await page.getByTestId('profile-option').evaluateAll((all) => all.map((el) => el.getAttribute('data-profile') ?? ''));
  await page.locator(`[data-testid="profile-option"][data-profile="${profile}"]`).click();
  await expect(page.getByTestId('profile-current')).toHaveAttribute('data-profile', profile);
  await closeSheets(page);
  return ids;
}

test('세 번째 사람을 더하면 그 이름으로 쓰고, 빼도 남긴 글의 이름은 그대로다', async ({ page }) => {
  await connect(page);
  await page.getByTestId('add-trip').click();
  await page.getByTestId('trip-title-input').fill('오사카');
  await page.getByTestId('trip-submit').click();
  await page.getByTestId('trip-open').click();

  await openPeople(page);
  await expect(page.getByTestId('admin-person')).toHaveCount(2);
  await page.getByTestId('admin-profile-add').click();
  // 이름 없는 자리는 저장되지 않으므로, 저장 단추가 먼저 말한다.
  await expect(page.getByTestId('admin-profiles-save')).toBeDisabled();
  await expect(page.getByTestId('admin-profiles-note')).toContainText('이름을 적어야');
  await page.getByTestId('admin-profile-label-p3').fill('세찬');
  await page.getByTestId('admin-profiles-save').click();
  await expect(page.getByTestId('admin-result')).toHaveText('일행을 저장했어요');
  await closeSheets(page);

  expect(await become(page, 'p3')).toEqual(['song', 'hoyabom', 'p3']);
  await page.getByTestId('tab-memo').click();
  await page.getByTestId('memo-input').fill('저는 토요일에 합류해요');
  await page.getByTestId('memo-send').click();
  await expect(page.getByTestId('memo-msg')).toHaveAttribute('data-own', 'true');

  await become(page, 'song');
  await expect(page.getByTestId('memo-msg')).toHaveAttribute('data-own', 'false');
  await expect(page.getByTestId('memo-msg-author')).toHaveText('세찬');
  // 설정은 나 말고 모두의 마지막 접속을 보인다.
  await page.getByTestId('sync-chip').click();
  await expect(page.getByTestId('profile-seen')).toHaveCount(2);
  await expect(page.getByTestId('profile-seen').last()).toContainText('세찬 · 마지막 접속');
  await closeSheets(page);

  await openPeople(page);
  await page.getByTestId('admin-profile-remove-p3').click();
  await page.getByTestId('admin-profiles-save').click();
  await expect(page.getByTestId('admin-result')).toHaveText('일행을 저장했어요');
  await closeSheets(page);
  expect(await become(page, 'song')).toEqual(['song', 'hoyabom']);
  await expect(page.getByTestId('memo-msg-author')).toHaveText('세찬');

  // 다시 넣으면 같은 자리다 — 새 사람이 아니다.
  await openPeople(page);
  await page.getByTestId('admin-profile-back-p3').click();
  await expect(page.getByTestId('admin-profile-label-p3')).toHaveValue('세찬');
});

test('여덟 명도 작은 폰에서 모두 고를 수 있다', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await connect(page);
  await openPeople(page);
  for (const id of ['p3', 'p4', 'p5', 'p6', 'p7', 'p8']) {
    await page.getByTestId('admin-profile-add').click();
    await page.getByTestId(`admin-profile-label-${id}`).fill(`이름이아주긴사람${id}`);
  }
  await expect(page.getByTestId('admin-profile-add')).toBeDisabled();
  const panel = page.getByTestId('admin-row-panel');
  expect(await panel.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
  await page.getByTestId('admin-profiles-save').click();
  await expect(page.getByTestId('admin-result')).toHaveText('일행을 저장했어요');
  await closeSheets(page);

  await page.getByTestId('sync-chip').click();
  await page.getByTestId('profile-switch').click();
  await expect(page.getByTestId('profile-option')).toHaveCount(8);
  const picker = page.getByTestId('profile-picker');
  expect(await picker.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
  // 넘치면 위에서부터 굴러야 한다 — 가운데 정렬이 첫 줄을 화면 위로 밀어내면 닿을 수 없다.
  await picker.evaluate((el) => el.scrollTo(0, 0));
  await expect(page.getByRole('heading', { name: '누구세요?' })).toBeInViewport();
  await page.locator('[data-testid="profile-option"][data-profile="p8"]').click();
  await expect(page.getByTestId('profile-current')).toHaveAttribute('data-profile', 'p8');
});
