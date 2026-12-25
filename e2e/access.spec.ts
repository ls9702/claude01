import { expect, test, type Page } from '@playwright/test';
import { startMockApi, type MockApi } from './mock-api';

/**
 * M56 — 접속 코드. 공개 주소의 부트스트랩 파일은 토큰을 싣지 않고, 처음 온 기기는
 * 코드를 한 번 입력한다. 여기서 지키는 약속은 둘이다: 코드 없이는 아무것도 보이지
 * 않는다. 그리고 코드 때문에 이 기기의 여행을 잃는 일은 없다.
 */

let api: MockApi;

test.beforeEach(async () => {
  api = await startMockApi('osaka-code-1234');
});

test.afterEach(async () => {
  await api.stop();
});

/** 새 배포의 부트스트랩 파일 — 토큰이 없다. */
async function open(page: Page, path = '/'): Promise<void> {
  await page.route('**/bootstrap-config.json', (route) =>
    route.fulfill({
      contentType: 'application/json',
      body: JSON.stringify({
        sync: { baseUrl: api.baseUrl },
        requireCode: true,
        aiEnabled: true,
      }),
    }),
  );
  await page.goto(path);
}

const enter = async (page: Page, code: string): Promise<void> => {
  await page.getByTestId('access-code').fill(code);
  await page.getByTestId('access-submit').click();
};

/** `default` 이름공간에 지금 적혀 있는 것 (`stores/persistMiddleware`의 IndexedDB). */
const storedWorkspace = (page: Page): Promise<string> =>
  page.evaluate(
    () =>
      new Promise<string>((resolve) => {
        const open = indexedDB.open('trip-board');
        open.onsuccess = () => {
          const read = open.result
            .transaction('state')
            .objectStore('state')
            .get('trip-board/workspace');
          read.onsuccess = () => {
            open.result.close();
            resolve(String(read.result ?? ''));
          };
        };
      }),
  );

const synced = (page: Page) =>
  expect(page.getByTestId('sync-chip')).toHaveAttribute('data-status', 'idle', { timeout: 15_000 });

test.describe('처음 온 기기', () => {
  // 공용 storageState는 프로필을 미리 골라 둔다 — 여기서는 정말로 처음이어야 한다.
  test.use({ storageState: { cookies: [], origins: [] } });

  test('코드를 먼저 묻고, 맞으면 「누구세요?」로 이어진다', async ({ page }) => {
    await open(page);
    await expect(page.getByTestId('access-gate')).toHaveAttribute('data-reason', 'first');
    await expect(page.getByTestId('profile-picker')).toHaveCount(0);
    await expect(page.getByTestId('tab-bar')).toHaveCount(0);
    // 보여 줄 여행이 없는 기기에는 건너뛰는 문도 없다.
    await expect(page.getByTestId('access-later')).toHaveCount(0);

    await enter(page, 'wrong');
    await expect(page.getByTestId('access-error')).toHaveText('코드가 맞지 않아요.');

    await enter(page, ' osaka-code-1234 ');
    await page.getByTestId('profile-option').first().click();
    await synced(page);

    // 한 번이면 된다.
    await page.reload();
    await synced(page);
    await expect(page.getByTestId('access-gate')).toHaveCount(0);
  });

  test('「누구세요?」에는 이 여행의 이름이 뜨고, 서버가 없어도 그 이름이다 (M60)', async ({ page }) => {
    api.setProfiles({ song: { label: '하나' }, hoyabom: { label: '두리' } });
    await open(page);
    // 코드 확인 뒤의 동기화를 막는다 — 이름은 코드를 확인한 그 답에 실려 와야 한다.
    await page.getByTestId('access-code').fill('osaka-code-1234');
    let asked = 0;
    await page.route(`${api.baseUrl}/**`, (route) => (asked++ === 0 ? route.continue() : route.abort()));
    await page.getByTestId('access-submit').click();
    // 앞 글자 하나는 동그라미에 든 것이다.
    await expect(page.getByTestId('profile-option')).toHaveText(['하하나', '두두리']);

    await page.reload();
    await expect(page.getByTestId('profile-option')).toHaveText(['하하나', '두두리']);
  });

  test('초대 링크는 코드를 대신 치고 주소창에서 지운다', async ({ page }) => {
    await open(page, '/#code=osaka-code-1234');
    await expect(page.getByTestId('profile-picker')).toBeVisible();
    expect(page.url()).not.toContain('osaka-code');
  });

  test('틀린 초대 링크는 고칠 수 있게 칸에 남는다', async ({ page }) => {
    await open(page, '/#code=old-code');
    await expect(page.getByTestId('access-error')).toHaveText('코드가 맞지 않아요.');
    await expect(page.getByTestId('access-code')).toHaveValue('old-code');
  });

  test('너무 많이 틀리면 기다리라고 말한다', async ({ page }) => {
    api.setThrottled(true);
    await open(page);
    await enter(page, 'osaka-code-1234');
    await expect(page.getByTestId('access-error')).toContainText('15분');
  });
});

test('코드를 바꾸면 다시 묻고, 이 기기의 여행은 그대로다', async ({ page }) => {
  await open(page);
  await enter(page, 'osaka-code-1234');
  await synced(page);
  await page.getByTestId('add-trip').click();
  await page.getByTestId('trip-title-input').fill('오사카');
  await page.getByTestId('trip-submit').click();
  await expect
    .poll(() => JSON.stringify(api.data()), { timeout: 15_000 })
    .toContain('오사카');

  api.setToken('brand-new-code');
  await page.reload();
  await expect(page.getByTestId('access-gate')).toHaveAttribute('data-reason', 'rejected');

  // 「나중에」 — 사본은 볼 수 있다.
  await page.getByTestId('access-later').click();
  await page.getByTestId('tab-trips').click();
  await expect(page.getByTestId('trip-card').filter({ hasText: '오사카' })).toBeVisible();

  await page.reload();
  await enter(page, 'brand-new-code');
  await synced(page);
  await page.getByTestId('tab-trips').click();
  await expect(page.getByTestId('trip-card').filter({ hasText: '오사카' })).toBeVisible();
});

test('코드를 넣기 전에 만든 여행은 처음 만난 세션으로 따라간다', async ({ page }) => {
  // 문이 없는 기기에서 먼저 여행을 만든다 (백업을 먼저 가져온 경우와 같다).
  await page.goto('/');
  await page.getByTestId('add-trip').click();
  await page.getByTestId('trip-title-input').fill('제주');
  await page.getByTestId('trip-submit').click();
  await expect(page.getByTestId('trip-card')).toHaveCount(1);
  // 화면보다 디스크가 늦다 — 적힌 것을 보고 나서 떠난다.
  await expect.poll(() => storedWorkspace(page)).toContain('제주');

  api.setSession('jeju-2027');
  await open(page);
  await enter(page, 'osaka-code-1234');
  await synced(page);
  await expect(page.getByTestId('trip-card').filter({ hasText: '제주' })).toBeVisible();
  await expect.poll(() => JSON.stringify(api.data())).toContain('제주');
  // 옛 자리는 비운다 — 언젠가 `default`를 만났을 때 섞여 들어가지 않게.
  await expect.poll(() => storedWorkspace(page)).toBe('');

  // 새 이름공간에 적혔으니 새로고침해도 그대로다.
  await page.reload();
  await expect(page.getByTestId('trip-card').filter({ hasText: '제주' })).toBeVisible();

  // 이제는 「처음」이 아니다 — 다음 세션으로는 따라가지 않는다.
  api.setSession('busan-2027');
  await page.reload();
  await expect(page.getByTestId('trip-card')).toHaveCount(0);
  await synced(page);
  expect(JSON.stringify(api.data())).not.toContain('제주');
});

test('일행이 함께 보는 자리에서는 새 여행을 직접 골라야 들어온다 (M60)', async ({ page }) => {
  await open(page);
  await enter(page, 'osaka-code-1234');
  await synced(page);

  const trip = (id: string, title: string) => ({
    id, title, currency: 'KRW', columnOrder: [], sheetOrder: [], createdAt: 1, updatedAt: 1,
  });
  const empty = { sheets: {}, columns: {}, cards: {}, days: {}, entries: {}, tombstones: [] };
  await page.getByTestId('sync-chip').click();
  await page.getByTestId('sync-import-input').setInputFiles({
    name: 'backup.json',
    mimeType: 'application/json',
    buffer: Buffer.from(
      JSON.stringify({
        exportedAt: 1,
        workspace: { schemaVersion: 1, trips: { o: trip('o', '오사카'), j: trip('j', '제주') }, ...empty },
      }),
    ),
  });

  const ask = page.getByTestId('import-trips');
  await expect(ask).toContainText('일행 모두에게 보여요');
  await expect(ask.getByTestId('import-trips-accept')).toBeDisabled();
  await ask.getByTestId('import-trip').filter({ hasText: '오사카' }).click();
  await ask.getByTestId('import-trips-accept').click();
  await expect(page.getByTestId('sync-notice')).toContainText('여행 1개');
  await expect
    .poll(() => Object.keys((api.data() as { trips?: object } | null)?.trips ?? {}), { timeout: 15_000 })
    .toEqual(['o']);
});

test('설정에서 초대 링크를 복사한다', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await open(page);
  await enter(page, 'osaka-code-1234');
  await synced(page);
  await page.getByTestId('sync-chip').click();
  await page.getByTestId('access-invite').click();
  await expect(page.getByTestId('sync-notice')).toContainText('초대 링크를 복사했어요');
  expect(await page.evaluate(() => navigator.clipboard.readText())).toMatch(/\/#code=osaka-code-1234$/);
});

test('도메인이 여행을 정하는 서버의 관리자 화면에는 「전환」이 없다', async ({ page }) => {
  api.setSites([
    { host: 'osaka.example.com', session: 'default' },
    { host: 'jeju.example.com', session: 'jeju' },
  ]);
  await open(page);
  await enter(page, 'osaka-code-1234');
  await synced(page);
  await page.getByTestId('sync-chip').click();
  await page.getByTestId('admin-open').click();
  await page.getByTestId('admin-token-input').fill(api.adminToken);
  await page.getByTestId('admin-token-submit').click();

  const rows = page.getByTestId('admin-session-row');
  await expect(rows).toHaveCount(2);
  await expect(rows.filter({ hasText: 'jeju.example.com' })).toHaveAttribute('data-id', 'jeju');
  await expect(page.getByTestId('admin-activate')).toHaveCount(0);
  await expect(page.getByTestId('admin-sites-note')).toBeVisible();
});
