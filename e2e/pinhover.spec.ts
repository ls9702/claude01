import { expect, test, type Locator, type Page } from '@playwright/test';
import { installFakeGoogle, type FakeGoogleState } from './fake-google';

/**
 * 핀 옆의 카드 (M69) — PC에서 핀에 마우스를 올리면 그 자리에서 카드가 읽힌다.
 *
 * 폰에서는 핀을 누르면 카드가 화면 아래에서 올라오고, 그것은 그대로여야 한다. 넓은 PC
 * 화면에서는 같은 자리가 핀에서 가장 먼 자리라, 올린 카드도 누른 카드도 핀 옆에 선다.
 *
 * 1. 구글 · OSM 두 지도 모두 올리면 뜨고 떼면 사라진다. 브라우저의 노란 이름표는 겹치지
 *    않는다.
 * 2. 누른 카드는 핀 옆에, 지도 안에 서고, 그동안 마우스 카드는 물러난다.
 * 3. 「내 맛집」도 같다. 지도를 끌면 누른 카드가 핀을 따라온다.
 * 4. 폰의 카드는 전과 같은 자리에 뜬다.
 * 5. 누른 카드의 「구글에서 검색」이 그 장소를 새 탭에서 찾는다.
 */

const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);
const FOOD_COLUMN = 5;
const NOTE = '줄이 길다\n현금만 받는다';

async function open(page: Page, engine: 'google' | 'osm'): Promise<void> {
  await page.route(/tile\.openstreetmap\.org/, (route) =>
    route.fulfill({ status: 200, contentType: 'image/png', body: PNG }),
  );
  if (engine === 'google') {
    await page.addInitScript(installFakeGoogle);
    await page.addInitScript(() => localStorage.setItem('trip-board/gmaps-key', 'fake-key'));
  }
  await page.goto('/');
  await page.getByTestId('add-trip').click();
  await page.getByTestId('trip-title-input').fill('오사카');
  await page.getByTestId('trip-submit').click();
  await page.getByTestId('trip-card').getByTestId('trip-open').click();
  await expect(page).toHaveURL(/#\/board$/);
}

async function addCard(page: Page, column: number, title: string, at: string): Promise<void> {
  await page.getByTestId('board-column').nth(column).getByTestId('add-card').click();
  await page.getByTestId('card-title-input').fill(title);
  await page.getByTestId('card-memo-input').fill(NOTE);
  await page.getByTestId('card-location-search').click();
  await page.getByTestId('place-search-input').fill(at);
  await page.getByTestId('place-search-coord').click();
  await expect(page.getByTestId('place-search')).toHaveCount(0);
  await page.getByTestId('card-budget-input').fill('12000');
  await page.getByTestId('card-submit').click();
  await expect(page.getByTestId('card-form')).toHaveCount(0);
}

async function openMap(page: Page, engine: 'google' | 'osm'): Promise<void> {
  await page.getByTestId('tab-map').click();
  if (engine === 'google') {
    await expect(page.getByTestId('google-map')).toHaveAttribute('data-status', 'ready');
    // 가짜 지도는 핀을 왼쪽 위에 쌓기만 한다 — 진짜처럼 지도 한가운데로 옮긴다.
    await page.addStyleTag({
      content:
        '[data-testid="gmap-marker"],[data-testid="usergourmet-pin"]{position:absolute;left:45%;top:45%}',
    });
  } else {
    await expect(page.getByTestId('map-root')).toHaveAttribute('data-ready', 'true');
  }
}

const boxOf = async (target: Locator) => (await target.boundingBox())!;

/** 카드가 핀 바로 옆에, 그리고 지도 안에 있는가. */
async function expectBeside(card: Locator, pin: Locator, map: Locator): Promise<void> {
  await expect(async () => {
    const [c, p, m] = [await boxOf(card), await boxOf(pin), await boxOf(map)];
    const gap = Math.max(c.x - (p.x + p.width), p.x - (c.x + c.width));
    expect(gap).toBeGreaterThanOrEqual(0);
    expect(gap).toBeLessThan(24);
    expect(c.y).toBeLessThan(p.y + p.height);
    expect(c.y + c.height).toBeGreaterThan(p.y);
    expect(c.x).toBeGreaterThanOrEqual(m.x);
    expect(c.y).toBeGreaterThanOrEqual(m.y);
    expect(c.x + c.width).toBeLessThanOrEqual(m.x + m.width + 1);
    expect(c.y + c.height).toBeLessThanOrEqual(m.y + m.height + 1);
  }).toPass({ timeout: 5_000 });
}

test.describe('PC', () => {
  test.use({ viewport: { width: 1280, height: 800 } });

  test('구글 지도 — 핀에 올리면 옆에 카드가 뜨고, 누르면 버튼까지 핀 옆에 선다', async ({
    page,
  }) => {
    await open(page, 'google');
    await addCard(page, 2, '이치란', '34.6687, 135.5013');
    await openMap(page, 'google');
    const pin = page.getByTestId('gmap-marker');
    const map = page.getByTestId('google-map');
    const hover = page.getByTestId('pin-hover');

    await pin.hover();
    await expect(hover).toContainText('이치란');
    await expect(hover).toContainText('현금만 받는다');
    await expect(hover.getByTestId('pin-hover-chip-budget')).toContainText('12,000');
    await expectBeside(hover, pin, map);
    // 같은 이름을 브라우저가 노란 딱지로 한 번 더 말하지 않는다.
    const titles = await page.evaluate(() =>
      (
        window as unknown as { __tripBoardFakeGoogle: { state: FakeGoogleState } }
      ).__tripBoardFakeGoogle.state.markers.map((marker) => marker.title),
    );
    expect(titles.at(-1)).toBe('');

    await page.mouse.move(4, 4);
    await expect(hover).toHaveCount(0);

    await pin.click();
    const popup = page.getByTestId('gmap-popup');
    await expect(popup.getByTestId('gmap-popup-edit')).toBeVisible();
    await expect(popup).toContainText('현금만 받는다');
    await expect(hover).toHaveCount(0);
    await expectBeside(popup, pin, map);

    // 손으로 찍은 핀이라 주소가 좌표뿐이다 — 검색어에는 이름만 실린다.
    const search = popup.getByTestId('gmap-popup-search');
    await expect(search).toHaveText('구글에서 검색');
    await expect(search).toHaveAttribute(
      'href',
      `https://www.google.com/search?q=${encodeURIComponent('이치란')}`,
    );
    await expect(search).toHaveAttribute('target', '_blank');

    await page.getByTestId('gmap-popup-close').click();
    await expect(popup).toHaveCount(0);
    await pin.hover({ position: { x: 4, y: 4 } });
    await page.mouse.move(4, 4);
    await pin.hover();
    await expect(hover).toBeVisible();

    // 지도를 확대하면 핀이 자리를 뜨므로 카드도 물러난다.
    await page.mouse.wheel(0, 200);
    await expect(hover).toHaveCount(0);
  });

  test('OSM 지도 — 카드 핀에 올리면 뜨고, 누르면 말풍선만 남는다', async ({ page }) => {
    await open(page, 'osm');
    await addCard(page, 2, '이치란', '34.6687, 135.5013');
    await openMap(page, 'osm');
    const pin = page.getByTestId('map-marker');
    const hover = page.getByTestId('pin-hover');

    await pin.hover();
    await expect(hover).toContainText('이치란');
    await expect(hover).toContainText('현금만 받는다');
    await expectBeside(hover, pin, page.getByTestId('map-root'));

    await pin.click();
    await expect(page.getByTestId('map-popup')).toContainText('현금만 받는다');
    await expect(page.getByTestId('map-popup-search')).toBeVisible();
    await expect(hover).toHaveCount(0);

    await page.getByTestId('map-popup-edit').click();
    await expect(page.getByTestId('card-form')).toBeVisible();
  });

  for (const engine of ['google', 'osm'] as const) {
    test(`내 맛집 핀도 같다 (${engine})`, async ({ page }) => {
      await open(page, engine);
      await addCard(page, FOOD_COLUMN, '아지노야', '34.6684, 135.5008');
      await openMap(page, engine);
      await page.getByTestId('usergourmet-toggle').click();
      const pin = page.getByTestId('usergourmet-pin');
      const [cardPin, cardPopup] =
        engine === 'google' ? ['gmap-marker', 'gmap-popup'] : ['map-marker', 'map-popup'];
      const map = page.getByTestId('map-root');

      await page.getByTestId('usergourmet-pin-disc').hover();
      await expect(page.getByTestId('pin-hover')).toContainText('아지노야');

      await page.getByTestId('usergourmet-pin-disc').click();
      const popup = page.getByTestId('usergourmet-popup');
      await expect(popup).toHaveAttribute('data-beside', 'true');
      await expect(page.getByTestId('usergourmet-popup-search')).toBeVisible();
      await expect(page.getByTestId('pin-hover')).toHaveCount(0);
      await expectBeside(popup, page.getByTestId('usergourmet-pin-disc'), map);

      // 카드 핀의 팝업과는 한 번에 하나만 열린다 — 핀 옆에 서면 둘이 나란히 남았다.
      await page.getByTestId(cardPin).dispatchEvent('click');
      await expect(page.getByTestId(cardPopup)).toBeVisible();
      await expect(popup).toHaveCount(0);
      await page.getByTestId('usergourmet-pin-disc').dispatchEvent('click');
      await expect(popup).toBeVisible();
      await expect(page.getByTestId(cardPopup)).toHaveCount(0);

      if (engine === 'osm') {
        // 지도를 끌면 핀과 함께 움직인다.
        const before = await boxOf(pin);
        const box = await boxOf(map);
        await page.mouse.move(box.x + box.width / 2, box.y + 60);
        await page.mouse.down();
        await page.mouse.move(box.x + box.width / 2 - 160, box.y + 90, { steps: 6 });
        await page.mouse.up();
        await expect.poll(async () => (await boxOf(pin)).x).toBeLessThan(before.x - 80);
        await expectBeside(popup, page.getByTestId('usergourmet-pin-disc'), map);
      }
    });
  }
});

test.describe('폰', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  test('핀을 누르면 카드는 그대로 아래에서 올라온다', async ({ page }) => {
    await open(page, 'google');
    await addCard(page, 2, '이치란', '34.6687, 135.5013');
    await openMap(page, 'google');
    await page.getByTestId('gmap-marker').tap();

    const popup = page.getByTestId('gmap-popup');
    await expect(popup).toHaveAttribute('data-beside', 'false');
    await expect(page.getByTestId('pin-hover')).toHaveCount(0);
    await expect(page.getByTestId('pin-card-note')).toHaveCount(0);
    const [card, map] = [await boxOf(popup), await boxOf(page.getByTestId('google-map'))];
    expect(card.x - map.x).toBeCloseTo(8, 0);
    expect(card.width).toBeCloseTo(map.width - 16, 0);
    expect(card.y + card.height).toBeCloseTo(map.y + map.height - 8, 0);

    // 검색과 길찾기는 한 줄이라 카드가 더 높아지지 않았다.
    const [search, way] = [
      await boxOf(page.getByTestId('gmap-popup-search')),
      await boxOf(page.getByTestId('gmap-popup-directions')),
    ];
    expect(search.y).toBeCloseTo(way.y, 0);
  });
});
