import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import {
  dragFakeMap,
  installFakeGoogle,
  rejectGoogleKey,
  serveGoogleScript,
  type FakeGoogleState,
} from './fake-google';

/**
 * 구글이 **기본** 지도다 — M63.
 *
 * `gmaps.spec`이 「구글 시트를 골랐을 때」를 지킨다면, 여기서 지키는 것은 아무것도
 * 고르지 않은 사람의 화면이다:
 *
 * 1. 엔진이 적히지 않은 시트(그리고 시트가 없는 여행)는 어느 범위에서나 구글이고,
 *    사람이 고른 `'osm'`만 어느 범위에서나 Leaflet이다.
 * 2. 카드 위치가 하나도 없는 여행도 목적지에서 열리고, 바뀌면 따라간다.
 * 3. 구글이 키를 거절하면 회색 지도가 아니라 OSM이 남는다.
 * 4. 카드 안의 작은 지도 둘도 같은 규칙을 따른다.
 *
 * 진짜 구글은 여기서도 뜨지 않는다 — 이유는 `e2e/fake-google.ts`.
 */

test.use({ viewport: { width: 1280, height: 800 } });

const GMAPS_KEY_STORAGE = 'trip-board/gmaps-key';

/** 오사카 난바, 그리고 도쿄 시부야. */
const NAMBA = { lat: 34.6659, lng: 135.5013 };
const SHIBUYA = { lat: 35.6595, lng: 139.7005 };

/** A transparent 1×1 png — enough for Leaflet to count as a loaded tile. */
const TILE_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);

/** 가짜가 받아 적은 호출들. */
const readFake = (page: Page): Promise<FakeGoogleState> =>
  page.evaluate(
    () =>
      (window as unknown as { __tripBoardFakeGoogle: { state: FakeGoogleState } })
        .__tripBoardFakeGoogle.state,
  ) as Promise<FakeGoogleState>;

async function stubNetwork(page: Page): Promise<void> {
  await page.route(/tile\.openstreetmap\.org/, (route) =>
    route.fulfill({ status: 200, contentType: 'image/png', body: TILE_PNG }),
  );
  await page.route('**/nominatim.openstreetmap.org/**', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: '[]' }),
  );
}

/** 구글 키가 있는 기기로 연다. `google`은 구글이 이 기기에 어떻게 구는가. */
async function open(
  page: Page,
  google: 'seam' | 'script' | 'blocked' | 'no-key' = 'seam',
): Promise<void> {
  await stubNetwork(page);
  if (google !== 'no-key') {
    await page.addInitScript((key) => localStorage.setItem(key, 'test-gmaps-key'), GMAPS_KEY_STORAGE);
  }
  if (google === 'seam') await page.addInitScript(installFakeGoogle);
  if (google === 'script') await serveGoogleScript(page);
  if (google === 'blocked') await page.route(/maps\.googleapis\.com/, (route) => route.abort());
  await page.goto('/');
  await expect(page.getByTestId('tab-bar')).toBeVisible();
}

async function createTrip(page: Page, title: string): Promise<void> {
  await page.getByTestId('tab-trips').click();
  await page.getByTestId('add-trip').click();
  await page.getByTestId('trip-title-input').fill(title);
  await page.getByTestId('trip-submit').click();
  await expect(page.getByTestId('trip-form')).toHaveCount(0);
  await page.getByTestId('trip-card').filter({ hasText: title }).getByTestId('trip-open').click();
  await expect(page).toHaveURL(/#\/board$/);
}

async function addCard(page: Page, title: string): Promise<void> {
  await page.getByTestId('board-column').nth(2).getByTestId('add-card').click();
  await page.getByTestId('card-title-input').fill(title);
  await page.getByTestId('card-submit').click();
  await expect(page.getByTestId('card-form')).toHaveCount(0);
}

async function openCard(page: Page, title: string): Promise<void> {
  await page.getByTestId('board-card').filter({ hasText: title }).click();
  await expect(page.getByTestId('card-form')).toBeVisible();
}

/** 좌표를 든 카드 한 장 — M37의 「좌표 붙여넣기」라 네트워크가 필요 없다. */
async function addLocatedCard(
  page: Page,
  title: string,
  point: { lat: number; lng: number },
): Promise<void> {
  await addCard(page, title);
  await openCard(page, title);
  await page.getByTestId('card-location-search').click();
  await page.getByTestId('place-search-input').fill(`${point.lat}, ${point.lng}`);
  await page.getByTestId('place-search-coord').click();
  await expect(page.getByTestId('place-search')).toHaveCount(0);
  await page.getByTestId('card-submit').click();
  await expect(page.getByTestId('card-form')).toHaveCount(0);
}

/** 마법사의 기본 그대로 일수 시트 하나 — 엔진은 건드리지 않는다. */
async function createDefaultSheet(page: Page): Promise<void> {
  await page.getByTestId('tab-timeline').click();
  await page.getByTestId('sheet-add').click();
  await expect(page.getByTestId('sheet-wizard')).toBeVisible();
  await page.getByTestId('wizard-mode-days').click();
  await page.getByTestId('wizard-submit').click();
  await expect(page.getByTestId('sheet-wizard')).toHaveCount(0);
  await expect(page.getByTestId('timeline-day')).not.toHaveCount(0);
}

interface BackupEntity {
  title?: string;
  updatedAt: number;
  mapEngine?: string;
  destination?: { lat: number; lng: number; address?: string };
}

interface Backup {
  trips: Record<string, BackupEntity>;
  sheets: Record<string, BackupEntity>;
}

/** 백업 파일 어딘가에 든 워크스페이스 — 겉포장의 모양에 기대지 않는다. */
function workspaceIn(value: unknown): Backup | null {
  if (typeof value !== 'object' || value === null) return null;
  if ('trips' in value && 'sheets' in value) return value as Backup;
  for (const inner of Object.values(value)) {
    const found = workspaceIn(inner);
    if (found) return found;
  }
  return null;
}

/**
 * 다른 기기가 고친 것을 받은 셈 친다 — 내보낸 백업을 고쳐 다시 가져온다.
 *
 * 화면을 떠나지 않고 데이터만 바꿀 수 있는 길이라, 지도가 **떠 있는 채로**
 * 따라가는지를 볼 수 있다.
 */
async function editFromOutside(page: Page, edit: (workspace: Backup) => void): Promise<Backup> {
  await page.getByTestId('sync-chip').click();
  await expect(page.getByTestId('sync-settings')).toBeVisible();
  const downloading = page.waitForEvent('download');
  await page.getByTestId('sync-export').click();
  const parsed: unknown = JSON.parse(readFileSync(await (await downloading).path(), 'utf8'));
  const workspace = workspaceIn(parsed);
  if (!workspace) throw new Error('백업에서 워크스페이스를 찾지 못했어요');
  const before = structuredClone(workspace);
  edit(workspace);
  await page.getByTestId('sync-import-input').setInputFiles({
    name: 'edited.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(parsed)),
  });
  await expect(page.getByTestId('sync-notice')).toContainText('가져왔어요');
  await page.getByTestId('sheet-close').click();
  await expect(page.getByTestId('sync-settings')).toHaveCount(0);
  return before;
}

const SCOPES = ['all', 'sheet', 'day', 'unscheduled'] as const;

/* ------------------------------------------------------------------ *
 * 1. 아무것도 고르지 않으면 구글이다
 * ------------------------------------------------------------------ */

test('엔진이 적히지 않은 시트는 어느 범위에서나 구글이고, 지도는 다시 서지 않는다', async ({
  page,
}) => {
  await open(page);
  await createTrip(page, '기본 지도');
  await addLocatedCard(page, '이치란', NAMBA);
  await createDefaultSheet(page);

  await page.getByTestId('tab-map').click();
  await expect(page.getByTestId('map-scope-all')).toHaveAttribute('data-active', 'true');
  for (const scope of SCOPES) {
    await page.getByTestId(`map-scope-${scope}`).click();
    await expect(page.getByTestId('google-map')).toHaveAttribute('data-status', 'ready');
    await expect(page.getByTestId('map-marker')).toHaveCount(0);
    await expect(page.locator('.leaflet-container')).toHaveCount(0);
    await expect(page.getByTestId('map-google-fallback')).toHaveCount(0);
  }
  // 범위 칩은 무엇을 올릴지만 바꾼다 — 지도를 새로 짓는 일이 아니다.
  expect((await readFake(page)).maps).toHaveLength(1);

  // 마법사의 기본을 그대로 둔 시트에는 아무것도 적히지 않는다.
  const saved = await editFromOutside(page, () => undefined);
  const engines = Object.values(saved.sheets).map((sheet) => sheet.mapEngine);
  expect(engines.length).toBeGreaterThan(0);
  expect(engines.every((engine) => engine === undefined)).toBe(true);
});

test("'osm'이 적힌 시트만 어느 범위에서나 Leaflet이다", async ({ page }) => {
  await open(page);
  await createTrip(page, '고른 지도');
  await addLocatedCard(page, '이치란', NAMBA);
  await createDefaultSheet(page);
  await editFromOutside(page, (workspace) => {
    for (const sheet of Object.values(workspace.sheets)) {
      sheet.mapEngine = 'osm';
      sheet.updatedAt += 1_000;
    }
  });

  await page.getByTestId('tab-map').click();
  for (const scope of SCOPES) {
    await page.getByTestId(`map-scope-${scope}`).click();
    await expect(page.locator('.leaflet-container')).toHaveCount(1);
    await expect(page.getByTestId('google-map')).toHaveCount(0);
    await expect(page.getByTestId('gourmet-toggle')).toHaveCount(0);
    await expect(page.getByTestId('map-google-fallback')).toHaveCount(0);
  }
  expect((await readFake(page)).maps).toHaveLength(0);
});

test('마법사에서 OSM을 고르면 시트에 남고, 사본도 그 값을 갖는다', async ({ page }) => {
  await open(page);
  await createTrip(page, '고른 OSM');
  await page.getByTestId('tab-timeline').click();
  await page.getByTestId('sheet-add').click();
  await page.getByTestId('wizard-mode-days').click();
  // 구글이 앞이고, 이미 골라져 있다.
  await expect(page.getByTestId('wizard-engine').locator('button').first()).toHaveAttribute(
    'data-testid',
    'wizard-engine-google',
  );
  await expect(page.getByTestId('wizard-engine')).toHaveAttribute('data-engine', 'google');
  await page.getByTestId('wizard-engine-osm').click();
  await page.getByTestId('wizard-submit').click();
  await expect(page.getByTestId('sheet-wizard')).toHaveCount(0);

  const saved = await editFromOutside(page, () => undefined);
  expect(Object.values(saved.sheets).map((sheet) => sheet.mapEngine)).toEqual(['osm']);

  // 그 시트의 OSM 사본도 `'osm'`이고, 기본 선택도 원본을 따른다.
  await page.getByTestId('sheet-menu').click();
  await page.getByTestId('sheet-duplicate').click();
  await expect(page.getByTestId('sheet-duplicate-engine')).toHaveAttribute('data-engine', 'osm');
  await page.getByTestId('confirm-accept').click();
  await expect(page.getByTestId('sheet-tab')).toHaveCount(2);
  const copied = await editFromOutside(page, () => undefined);
  expect(Object.values(copied.sheets).map((sheet) => sheet.mapEngine)).toEqual(['osm', 'osm']);
});

test('OSM이 적힌 빈 시트를 채울 때는 그 선택에서 시작하고, 구글을 고르면 표시가 걷힌다', async ({
  page,
}) => {
  await open(page);
  await createTrip(page, '빈 껍데기');
  await page.getByTestId('tab-timeline').click();
  await expect(page.getByTestId('sheet-tab')).toHaveCount(1);
  await editFromOutside(page, (workspace) => {
    for (const sheet of Object.values(workspace.sheets)) {
      sheet.mapEngine = 'osm';
      sheet.updatedAt += 1_000;
    }
  });

  await page.getByTestId('sheet-add').click();
  await page.getByTestId('wizard-mode-days').click();
  await expect(page.getByTestId('wizard-engine')).toHaveAttribute('data-engine', 'osm');
  await page.getByTestId('wizard-engine-google').click();
  await page.getByTestId('wizard-submit').click();
  await expect(page.getByTestId('sheet-wizard')).toHaveCount(0);

  const saved = await editFromOutside(page, () => undefined);
  expect(Object.values(saved.sheets).map((sheet) => sheet.mapEngine)).toEqual([undefined]);
});

test('키 없는 기기는 기본 시트를 말없이 OSM으로 그리고, 구글을 고른 시트에서만 말한다', async ({
  page,
}) => {
  await open(page, 'no-key');
  await createTrip(page, '키 없는 기기');
  await addLocatedCard(page, '이치란', NAMBA);
  await createDefaultSheet(page);

  await page.getByTestId('tab-map').click();
  await expect(page.getByTestId('map-marker')).toHaveCount(1);
  await expect(page.getByTestId('map-google-fallback')).toHaveCount(0);

  // 구글이 기본이 아니던 때에 「구글 지도」를 고른 시트.
  await editFromOutside(page, (workspace) => {
    for (const sheet of Object.values(workspace.sheets)) {
      sheet.mapEngine = 'google';
      sheet.updatedAt += 1_000;
    }
  });
  await expect(page.getByTestId('map-google-fallback')).toHaveAttribute('data-reason', 'no-key');
  await expect(page.getByTestId('map-marker')).toHaveCount(1);
});

/* ------------------------------------------------------------------ *
 * 2. 어디서 열리는가
 * ------------------------------------------------------------------ */

test('위치가 하나도 없는 여행은 목적지에서 열리고, 목적지가 바뀌면 따라간다', async ({ page }) => {
  await open(page);
  await createTrip(page, '빈 여행');

  // 목적지도 없다 — 세계 지도 위에 안내 카드가 뜬다.
  await page.getByTestId('tab-map').click();
  await expect(page.getByTestId('google-map')).toHaveAttribute('data-status', 'ready');
  const empty = page.getByTestId('map-empty');
  await expect(empty).toBeVisible();
  let state = await readFake(page);
  expect(state.maps[0].options).toMatchObject({ center: { lat: 20, lng: 0 }, zoom: 2 });

  // 안내 카드는 누를 수 없어 `elementFromPoint`로는 지도가 잡힌다 — 지도 **위**에
  // 있는지는 쌓임 순서로 확인한다.
  const stacking = await page.evaluate(() => {
    const canvas = document.querySelector('[data-testid="google-map-canvas"]')!;
    const overlay = document.querySelector('[data-testid="map-empty"]')!.parentElement!;
    return {
      canvas: getComputedStyle(canvas).isolation,
      overlay: Number(getComputedStyle(overlay).zIndex),
    };
  });
  expect(stacking.canvas).toBe('isolate');
  expect(stacking.overlay).toBeGreaterThan(0);

  // 지도를 켜 둔 채로 짝이 목적지를 정했다.
  await editFromOutside(page, (workspace) => {
    for (const trip of Object.values(workspace.trips)) {
      trip.destination = { ...NAMBA, address: '오사카' };
      trip.updatedAt += 1_000;
    }
  });
  await expect
    .poll(async () => (await readFake(page)).centers.at(-1))
    .toEqual(NAMBA);
  expect((await readFake(page)).zooms.at(-1)).toBe(11);
  await expect(empty).toBeVisible();

  // 그리고 바꾸면 또 간다.
  await editFromOutside(page, (workspace) => {
    for (const trip of Object.values(workspace.trips)) {
      trip.destination = { ...SHIBUYA, address: '도쿄' };
      trip.updatedAt += 1_000;
    }
  });
  await expect
    .poll(async () => (await readFake(page)).centers.at(-1))
    .toEqual(SHIBUYA);

  // 다시 들어오면 처음부터 그 자리에서 선다.
  await page.getByTestId('tab-board').click();
  await page.getByTestId('tab-map').click();
  await expect(page.getByTestId('google-map')).toHaveAttribute('data-status', 'ready');
  state = await readFake(page);
  expect(state.maps.at(-1)!.options).toMatchObject({ center: SHIBUYA, zoom: 11 });
});

test('핀이 하나뿐이어도 동네가 보이는 배율까지만 들어간다', async ({ page }) => {
  await open(page);
  await createTrip(page, '한 곳');
  await addLocatedCard(page, '이치란', NAMBA);
  await page.getByTestId('tab-map').click();
  await expect(page.getByTestId('google-map')).toHaveAttribute('data-status', 'ready');

  const { fits } = await readFake(page);
  expect(fits.length).toBeGreaterThan(0);
  const width = (await page.getByTestId('google-map-canvas').boundingBox())!.width;
  const lngs = fits.at(-1)!.points.map((point) => point.lng);
  const span = Math.max(...lngs) - Math.min(...lngs);
  // 구글이 이 범위에 고를 배율 — 세계 한 바퀴는 배율 z에서 256·2^z px이다.
  const zoom = Math.log2(((width - 96) * 360) / (256 * span));
  expect(Math.floor(zoom)).toBe(15);
});

/* ------------------------------------------------------------------ *
 * 3. 구글이 키를 거절한다
 * ------------------------------------------------------------------ */

test('구글이 키를 거절하면 회색 지도 대신 OSM이 서고, 다시 시도하지 않는다', async ({ page }) => {
  await open(page, 'script');
  await createTrip(page, '거절된 키');
  await addLocatedCard(page, '이치란', NAMBA);

  // 스크립트도 지도도 멀쩡히 선다 — 여기까지는 성공과 구별되지 않는다.
  await page.getByTestId('tab-map').click();
  await expect(page.getByTestId('google-map')).toHaveAttribute('data-status', 'ready');

  await rejectGoogleKey(page);
  await expect(page.getByTestId('google-map')).toHaveCount(0);
  await expect(page.getByTestId('map-marker')).toHaveCount(1);
  await expect(page.getByTestId('map-root')).toHaveAttribute('data-ready', 'true');
  const note = page.getByTestId('map-google-fallback');
  await expect(note).toHaveAttribute('data-reason', 'failed');
  await expect(note).toHaveText('구글 지도를 불러오지 못해 OSM으로 보여요');

  // 스크립트는 그대로 살아 있지만, 그것으로 회색 지도를 또 짓지는 않는다.
  await page.getByTestId('tab-board').click();
  await page.getByTestId('tab-map').click();
  await expect(page.getByTestId('map-marker')).toHaveCount(1);
  await expect(note).toBeVisible();
  expect(await fakeMapCount(page)).toBe(1);
});

/** 지금까지 만들어진 구글 지도의 수. */
const fakeMapCount = (page: Page): Promise<number> =>
  page.evaluate(
    () => (window as unknown as { __tripBoardFakeMaps: unknown[] }).__tripBoardFakeMaps.length,
  );

/* ------------------------------------------------------------------ *
 * 4. 카드 안의 작은 지도 둘
 * ------------------------------------------------------------------ */

test('「지도에서 선택」은 구글 지도의 한가운데를 따라가고, 그 좌표를 저장한다', async ({ page }) => {
  await open(page);
  await createTrip(page, '손으로 찍기');
  await addCard(page, '골목 카페');
  await openCard(page, '골목 카페');
  await page.getByTestId('card-location-pin').click();

  await expect(page.getByTestId('pin-picker-map')).toHaveAttribute('data-ready', 'true');
  await expect(page.getByTestId('small-google-map')).toHaveAttribute('data-gestures', 'greedy');
  await expect(page.locator('.leaflet-container')).toHaveCount(0);
  const center = page.getByTestId('pin-picker-center');
  await expect(center).toContainText('37.5665, 126.9780');
  // 움직이기 전에도 저장할 좌표는 화면에 적힌 그 좌표다.
  await expect(center).toHaveAttribute('data-lat', '37.5665');

  await dragFakeMap(page, NAMBA);
  await expect(center).toHaveAttribute('data-lat', String(NAMBA.lat));
  await expect(center).toHaveAttribute('data-lng', String(NAMBA.lng));
  await expect(center).toContainText('34.6659, 135.5013');

  await page.getByTestId('pin-picker-confirm').click();
  await expect(page.getByTestId('pin-picker')).toHaveCount(0);
  const address = page.getByTestId('card-location-address');
  await expect(address).toHaveAttribute('data-lat', String(NAMBA.lat));
  await expect(address).toHaveAttribute('data-lng', String(NAMBA.lng));

  // 다시 열면 그 자리에서, 가까이 시작한다.
  await page.getByTestId('card-location-pin').click();
  await expect(page.getByTestId('pin-picker-map')).toHaveAttribute('data-ready', 'true');
  expect((await readFake(page)).maps.at(-1)!.options).toMatchObject({ center: NAMBA, zoom: 16 });
});

test('핀을 옮기는 중에 거절당하면, 옮겨 둔 자리에서 Leaflet으로 이어진다', async ({ page }) => {
  await open(page, 'script');
  await createTrip(page, '고르다 거절');
  await addCard(page, '골목 카페');
  await openCard(page, '골목 카페');
  await page.getByTestId('card-location-pin').click();
  await expect(page.getByTestId('pin-picker-map')).toHaveAttribute('data-ready', 'true');
  await dragFakeMap(page, NAMBA);
  await expect(page.getByTestId('pin-picker-center')).toHaveAttribute('data-lat', '34.6659');

  await rejectGoogleKey(page);
  await expect(page.getByTestId('small-google-map')).toHaveCount(0);
  await expect(page.getByTestId('pin-picker').locator('.leaflet-container')).toHaveCount(1);
  await expect(page.getByTestId('pin-picker-map')).toHaveAttribute('data-ready', 'true');
  await expect(page.getByTestId('pin-picker-center')).toContainText('34.6659, 135.5013');

  // Leaflet도 제 일을 한다 — 끌면 좌표가 따라오고, 그 값이 저장된다.
  const box = (await page.getByTestId('pin-picker-map').boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 - 200, box.y + box.height / 2, { steps: 8 });
  await page.mouse.up();
  await expect
    .poll(async () => Number(await page.getByTestId('pin-picker-center').getAttribute('data-lng')))
    .toBeGreaterThan(NAMBA.lng);
});

test('「위치 확인」도 구글로 그리고, 휠과 한 손가락은 시트에 양보한다', async ({ page }) => {
  await open(page);
  await createTrip(page, '확인하기');
  await addLocatedCard(page, '이치란', NAMBA);
  await openCard(page, '이치란');
  await page.getByTestId('location-preview-open').click();

  const map = page.getByTestId('location-preview-map');
  await expect(map).toHaveAttribute('data-ready', 'true');
  await expect(map).toHaveAttribute('data-lat', String(NAMBA.lat));
  await expect(map).toHaveAttribute('data-lng', String(NAMBA.lng));
  await expect(page.getByTestId('location-preview-pin')).toHaveCount(1);
  await expect(page.locator('.leaflet-container')).toHaveCount(0);

  const state = await readFake(page);
  // `cooperative`가 곧 그 양보다 (구글 문서: 휠·한 손가락은 페이지를 스크롤한다).
  expect(state.maps.at(-1)!.options).toMatchObject({
    center: NAMBA,
    zoom: 16,
    gestureHandling: 'cooperative',
    zoomControl: true,
  });
  expect(state.markers.at(-1)).toMatchObject({ ...NAMBA, testId: 'location-preview-pin' });

  // 지도를 옮겨도 카드의 위치는 그대로다 — 보기 전용이다.
  await dragFakeMap(page, SHIBUYA);
  await expect(map).toHaveAttribute('data-lat', String(NAMBA.lat));
  await page.getByTestId('map-modal-close').click();
  await expect(page.getByTestId('card-location-address')).toHaveAttribute(
    'data-lat',
    String(NAMBA.lat),
  );
});

test('구글을 못 불러오면 두 작은 지도도 말없이 Leaflet이다', async ({ page }) => {
  await open(page, 'blocked');
  await createTrip(page, '막힌 구글');
  await addLocatedCard(page, '이치란', NAMBA);
  await openCard(page, '이치란');

  await page.getByTestId('location-preview-open').click();
  await expect(page.getByTestId('location-preview').locator('.leaflet-container')).toHaveCount(1);
  await expect(page.getByTestId('location-preview-map')).toHaveAttribute('data-ready', 'true');
  await expect(page.getByTestId('location-preview-pin')).toHaveCount(1);
  await page.getByTestId('map-modal-close').click();

  await page.getByTestId('card-location-pin').click();
  await expect(page.getByTestId('pin-picker').locator('.leaflet-container')).toHaveCount(1);
  await expect(page.getByTestId('pin-picker-map')).toHaveAttribute('data-ready', 'true');
  await expect(page.getByTestId('pin-picker-center')).toContainText('34.6659, 135.5013');
});

test('보고 있는 「위치 확인」에서 거절당해도 핀이 남는다', async ({ page }) => {
  await open(page, 'script');
  await createTrip(page, '확인하다 거절');
  await addLocatedCard(page, '이치란', NAMBA);
  await openCard(page, '이치란');
  await page.getByTestId('location-preview-open').click();
  await expect(page.getByTestId('small-google-map')).toHaveCount(1);
  await expect(page.getByTestId('location-preview-map')).toHaveAttribute('data-ready', 'true');

  await rejectGoogleKey(page);
  await expect(page.getByTestId('small-google-map')).toHaveCount(0);
  await expect(page.getByTestId('location-preview').locator('.leaflet-container')).toHaveCount(1);
  await expect(page.getByTestId('location-preview-map')).toHaveAttribute('data-ready', 'true');
  await expect(page.getByTestId('location-preview-pin')).toHaveCount(1);
});

/* ------------------------------------------------------------------ *
 * 5. 왼쪽 줄의 버튼들 — 이제 모든 범위에 🍜이 선다
 * ------------------------------------------------------------------ */

for (const size of [
  { width: 390, height: 844 },
  { width: 360, height: 640 },
]) {
  test(`폰에서 전체화면·🍜·⭐ 버튼이 어느 범위에서도 겹치지 않는다 (${size.width}×${size.height})`, async ({
    page,
  }) => {
    await page.setViewportSize(size);
    await open(page);
    await createTrip(page, '버튼 자리');
    await addLocatedCard(page, '이치란', NAMBA);
    await createDefaultSheet(page);
    await page.getByTestId('tab-map').click();

    for (const scope of SCOPES) {
      await page.getByTestId(`map-scope-${scope}`).click();
      await expect(page.getByTestId('gourmet-toggle')).toBeVisible();
      const boxes: { x: number; y: number; width: number; height: number }[] = [];
      for (const testId of ['map-fullscreen', 'gourmet-toggle', 'usergourmet-toggle']) {
        boxes.push((await page.getByTestId(testId).boundingBox())!);
      }
      for (let index = 1; index < boxes.length; index += 1) {
        const above = boxes[index - 1];
        expect(boxes[index].y).toBeGreaterThanOrEqual(above.y + above.height);
      }
      const root = (await page.getByTestId('map-root').boundingBox())!;
      const last = boxes[boxes.length - 1];
      expect(last.y + last.height).toBeLessThanOrEqual(root.y + root.height);
    }
  });
}
