import { expect, test, type Page } from '@playwright/test';
import { startMockApi, type MockApi } from './mock-api';

/**
 * 📤 사진 보관 — 원본 그대로, 여행마다 제 폴더로 (M46 · M64).
 *
 * The feature's whole claim is that nothing between the camera roll and the
 * disk touches the file, so the assertion that matters is a **byte count**: the
 * mock stores the length it actually received, and a build that quietly
 * compressed on the way (the way card photos are compressed, deliberately)
 * would fail this and nothing else.
 *
 * The rest is the shape of the sheet: a batch reports `n/N` while it runs and a
 * summary when it stops, a file that is not a photo is skipped rather than
 * failing the whole batch, and the button is not there at all on a device with
 * no server to file to.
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

/** Sets the archive folder through the admin sheet, the way the owner would. */
async function setArchiveFolder(page: Page, folder: string): Promise<void> {
  await page.getByTestId('sync-chip').click();
  await page.getByTestId('admin-open').click();
  await page.getByTestId('admin-token-input').fill(api.adminToken);
  await page.getByTestId('admin-token-submit').click();
  await expect(page.getByTestId('admin-usage')).toBeVisible();
  await page.getByTestId('admin-archive-folder').fill(folder);
  await page.getByTestId('admin-archive-save').click();
  await expect(page.getByTestId('admin-result')).toHaveAttribute('data-tone', 'ok');
  await page.getByTestId('sheet-close').last().click();
  await page.getByTestId('sheet-close').click();
  await expect(page.getByTestId('sync-settings')).toHaveCount(0);
}

async function createTrip(page: Page, title: string): Promise<void> {
  await page.getByTestId('tab-trips').click();
  await page.getByTestId('add-trip').click();
  await page.getByTestId('trip-title-input').fill(title);
  await page.getByTestId('trip-submit').click();
  await expect(page.getByTestId('trip-form')).toHaveCount(0);
}

/** A recognisable blob of bytes, big enough that a resize would change it. */
const photoBytes = (size: number, fill: number): Buffer => Buffer.alloc(size, fill);

test('동기화가 없는 기기에는 버튼이 아예 없다', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByTestId('tab-bar')).toBeVisible();
  // GitHub Pages 배포가 이 상태다 — 보낼 곳이 없으면 보내기 버튼도 없다.
  await expect(page.getByTestId('photo-archive-open')).toHaveCount(0);
});

test('사진 두 장을 원본 그대로 보관한다', async ({ page }) => {
  await page.goto('/');
  await configureSync(page);
  await setArchiveFolder(page, '2026-11-osaka');
  await createTrip(page, '오사카 4박');

  await page.getByTestId('photo-archive-open').click();
  await expect(page.getByTestId('photo-archive')).toBeVisible();

  await page.getByTestId('photo-archive-input').setInputFiles([
    { name: 'IMG_0001.jpg', mimeType: 'image/jpeg', buffer: photoBytes(40_000, 0x11) },
    { name: '오사카 여행.png', mimeType: 'image/png', buffer: photoBytes(25_000, 0x22) },
  ]);

  await expect(page.getByTestId('photo-archive-progress')).toHaveAttribute('data-done', '2');
  await expect(page.getByTestId('photo-archive-progress')).toContainText('2장 보관했어요');
  await expect(page.getByTestId('photo-archive-row')).toHaveCount(2);

  const stored = api.archived();
  expect(stored).toHaveLength(2);
  // **원본 그대로.** 카드 사진은 500KB로 갈아 넣지만 보관함은 그 반대다 —
  // 바이트 수가 그대로여야 이 기능이 존재할 이유가 있다.
  expect(stored[0].bytes).toBe(40_000);
  expect(stored[1].bytes).toBe(25_000);

  // 한글 파일명은 서버가 쓸 수 있는 이름으로 다시 지어진다.
  // 끝에는 내용 해시가 붙는다 — 서버에서 지워진 이름을 다른 사진이 다시 쓰지 못하게.
  expect(stored[0].name).toMatch(/^IMG_0001-[0-9a-f]{12}\.jpg$/);
  expect(stored[1].name).toMatch(/^photo-[0-9a-f]{12}\.png$/);
  expect(stored[0].tripName).toBe('오사카 4박');

  await expect(page.getByTestId('photo-archive-row').first()).toContainText('보관됨');
  await expect(page.getByTestId('photo-archive-status')).toHaveText('서버에 2장 보관됨');
});

test('사진이 아닌 파일은 건너뛰고 나머지는 보관한다', async ({ page }) => {
  await page.goto('/');
  await configureSync(page);
  await setArchiveFolder(page, '2026-11-osaka');
  await createTrip(page, '오사카 4박');

  await page.getByTestId('photo-archive-open').click();
  await page.getByTestId('photo-archive-input').setInputFiles([
    { name: 'clip.mp4', mimeType: 'video/mp4', buffer: photoBytes(1_000, 0x33) },
    { name: 'IMG_0002.heic', mimeType: 'image/heic', buffer: photoBytes(9_000, 0x44) },
  ]);

  await expect(page.getByTestId('photo-archive-progress')).toHaveAttribute('data-done', '2');
  // 스무 장 중 한 장이 화면 녹화라고 해서 스무 장이 다 거절되면 쓸모가 없다.
  await expect(page.getByTestId('photo-archive-progress')).toContainText('1장 보관했어요');
  await expect(page.getByTestId('photo-archive-progress')).toContainText('건너뛰었어요');

  await expect(
    page.locator('[data-testid="photo-archive-row"][data-outcome="skipped"]'),
  ).toHaveCount(1);
  expect(api.archived()).toHaveLength(1);
  expect(api.archived()[0].name).toMatch(/^IMG_0002-/);
});

test('보관 폴더가 없으면 서버의 한국어 안내가 그대로 뜬다', async ({ page }) => {
  await page.goto('/');
  await configureSync(page);
  await createTrip(page, '오사카 4박');

  await page.getByTestId('photo-archive-open').click();
  await expect(page.getByTestId('photo-archive-status')).toContainText('보관 폴더가 정해지지 않았어요');
  await page.getByTestId('photo-archive-input').setInputFiles([
    { name: 'IMG_0003.jpg', mimeType: 'image/jpeg', buffer: photoBytes(5_000, 0x55) },
  ]);

  const row = page.locator('[data-testid="photo-archive-row"][data-outcome="failed"]');
  await expect(row).toHaveCount(1);
  await expect(row).toContainText('관리자');
  expect(api.archived()).toHaveLength(0);
});

test('여행을 골라 보관하고, NAS로 옮겨진 뒤에는 그렇게 말한다', async ({ page }) => {
  await page.goto('/');
  await configureSync(page);
  await setArchiveFolder(page, 'crew');
  await page.reload();
  await page.getByTestId('photo-archive-open').click();
  // 어느 폴더에 둘지 알 수 없으면 고르게 하지 않는다.
  await expect(page.getByTestId('photo-archive-no-trip')).toBeVisible();
  await expect(page.getByTestId('photo-archive-pick')).toBeDisabled();
  await page.getByTestId('sheet-close').click();

  await createTrip(page, '오사카');
  await createTrip(page, '제주');

  await page.getByTestId('photo-archive-open').click();
  const upload = (name: string, fill: number) =>
    page
      .getByTestId('photo-archive-input')
      .setInputFiles([{ name, mimeType: 'image/jpeg', buffer: photoBytes(2_000, fill) }]);
  await page.getByTestId('photo-archive-trip').selectOption({ label: '오사카' });
  await upload('IMG_1.jpg', 1);
  await expect(page.getByTestId('photo-archive-status')).toHaveText('서버에 1장 보관됨');
  await page.getByTestId('photo-archive-trip').selectOption({ label: '제주' });
  await expect(page.getByTestId('photo-archive-status')).toHaveText('아직 보관한 원본이 없어요');
  await upload('IMG_1.jpg', 2);
  await expect(page.getByTestId('photo-archive-status')).toHaveText('서버에 1장 보관됨');

  expect(api.archived().map((item) => item.tripName)).toEqual(['오사카', '제주']);
  expect(new Set(api.archived().map((item) => item.trip)).size).toBe(2);

  api.nasTook();
  // 같은 사진을 또 올리면 이미 있다고 말하고, 서버에 다시 쌓지 않는다.
  await upload('IMG_1.jpg', 2);
  await expect(page.getByTestId('photo-archive-row')).toContainText('이미 보관돼 있어요');
  await expect(page.getByTestId('photo-archive-status')).toContainText('NAS로 옮겨짐 1장');
  expect(api.archived()).toHaveLength(2);
});

test('서버에 자리가 없으면 첫 장에서 멈춘다', async ({ page }) => {
  await page.goto('/');
  await configureSync(page);
  await setArchiveFolder(page, 'crew');
  await createTrip(page, '오사카');
  api.setArchiveFull(true);

  let sent = 0;
  page.on('request', (request) => {
    if (request.method() === 'POST' && request.url().includes('/archive.php')) sent += 1;
  });

  await page.getByTestId('photo-archive-open').click();
  await page.getByTestId('photo-archive-input').setInputFiles(
    [1, 2, 3].map((fill) => ({
      name: `IMG_${fill}.jpg`,
      mimeType: 'image/jpeg',
      buffer: photoBytes(2_000, fill),
    })),
  );
  await expect(page.getByTestId('photo-archive-progress')).toHaveText('3장 실패');
  await expect(page.getByTestId('photo-archive-row').first()).toContainText('공간이 부족');
  // 나머지는 보내지도 않는다 — 똑같이 거절될 사진에 폰의 데이터를 쓰지 않는다.
  await expect(page.getByTestId('photo-archive-row').last()).toContainText('보내지 않았어요');
  expect(sent).toBe(1);
});
