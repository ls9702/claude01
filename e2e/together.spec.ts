import { expect, test, type Browser, type BrowserContext, type Page } from '@playwright/test';
import { startMockApi, type MockApi } from './mock-api';

/**
 * 일행이 함께 AI에게 묻는 대화, 목록이 먼저인 화면, 제목 바꾸기 (M66).
 *
 * 두 기기가 같은 대화를 본다는 것이 전부다: 남의 말에는 이름이 붙고, 남이 물은 것은
 * 저절로 나타나며, 그동안 내가 쓰던 글과 읽던 자리는 그대로여야 한다.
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

/** 시험이 끝나면 꺼야 한다 — 남은 기기는 다음 시험의 서버에 제 여행을 올린다. */
const devices: BrowserContext[] = [];
test.afterEach(async () => {
  for (const device of devices.splice(0)) await device.close();
});

/** 남이 물은 것이 나타나기까지 — 되묻는 간격(3초)보다 넉넉히. */
const SOON = { timeout: 10_000 };

const LONG_NAME = '김수한무거북이와두루미삼천갑자동방삭그리고아주긴이름';
const PEOPLE = {
  song: { label: '하나' },
  hoyabom: { label: '지수' },
  p3: { label: LONG_NAME },
};

type People = Record<string, { label: string; left?: boolean }>;

/** 접속과 AI를 이미 켠 기기 하나에서 「AI 대화」를 연다. */
async function openAi(browser: Browser, profile: string, people: People = PEOPLE, width = 1280): Promise<Page> {
  api.setProfiles(people);
  const context = await browser.newContext({ viewport: { width, height: 720 } });
  devices.push(context);
  await context.addInitScript(
    ([seed]) => {
      for (const [key, value] of Object.entries(seed)) localStorage.setItem(key, JSON.stringify(value));
    },
    [
      {
        'trip-board/profile': profile,
        'trip-board/ai': { enabled: true },
        'trip-board/sync-settings': { baseUrl: api.baseUrl, token: api.token },
        'trip-board/server-profiles': people,
      },
    ],
  );
  const page = await context.newPage();
  await page.goto('/');
  await page.getByTestId('add-trip').click();
  await page.getByTestId('trip-title-input').fill(`${profile} 여행`);
  await page.getByTestId('trip-submit').click();
  await page.getByTestId('trip-card').filter({ hasText: profile }).getByTestId('trip-open').click();
  await page.getByTestId('ai-ask-open').click();
  await expect(page.getByTestId('ai-chat')).toBeVisible();
  return page;
}

async function ask(page: Page, text: string): Promise<void> {
  await page.getByTestId('ai-chat-input').fill(text);
  await page.getByTestId('ai-chat-send').click();
}

/** 화면을 거치지 않고 곧장 서버에 묻는다. 답을 붙들어 두었으면(`holdChat`) 기다리지 않는다. */
async function askServer(profile: string, id: string, input: Record<string, string>): Promise<void> {
  const query = new URLSearchParams(id === '' ? { profile } : { profile, id });
  const response = await fetch(`${api.baseUrl}/chat.php?${query}`, {
    method: 'POST',
    headers: { 'X-Sync-Token': api.token },
    body: JSON.stringify({ context: '', ...input }),
  });
  await response.text();
}

const together = (page: Page) => page.getByTestId('ai-chat-together').click();
const rows = (page: Page) => page.getByTestId('ai-chat-row');
const questions = (page: Page) => page.locator('[data-testid="ai-chat-message"][data-role="user"]');
const answers = (page: Page) => page.locator('[data-testid="ai-chat-message"][data-role="assistant"]');

test('두 기기가 같은 함께 대화를 보며 이어 묻는다', async ({ browser }) => {
  const hana = await openAi(browser, 'song');
  const jisu = await openAi(browser, 'hoyabom');
  await together(hana);
  await together(jisu);
  await expect(jisu.getByTestId('ai-chat-empty')).toContainText('이어 묻는 자리');

  await ask(hana, '비 오는 날 어디 가요?');
  await expect(answers(hana)).toHaveCount(1);
  // 빈 화면을 띄워 둔 지수에게도 그 대화가 목록으로 나타난다.
  await expect(rows(jisu)).toHaveCount(1, SOON);
  await jisu.getByTestId('ai-chat-open').click();
  await expect(questions(jisu).getByTestId('ai-chat-author')).toHaveText('하나');
  await expect(questions(jisu).getByTestId('avatar')).toHaveAttribute('data-profile', 'song');
  // 내 말에는 이름을 붙이지 않는다.
  await expect(hana.getByTestId('ai-chat-author')).toHaveCount(0);

  await ask(jisu, '환전은요?');
  await expect(answers(jisu)).toHaveCount(2);
  await expect(answers(hana)).toHaveCount(2, SOON);
  await expect(hana.getByTestId('ai-chat-author')).toHaveText('지수');

  expect(api.chatCalls().map(({ profile, by, name }) => [profile, by, name])).toEqual([
    ['together', 'song', '하나'],
    ['together', 'hoyabom', '지수'],
  ]);
  // 「나」의 목록에는 없다.
  await jisu.getByTestId('ai-chat-mine').click();
  await expect(jisu.getByTestId('ai-chat-empty')).toContainText('지금 보는 여행과 일정');
});

test('옆 사람의 답이 쓰이는 동안에는 기다리고, 멈추기는 물은 사람에게만 있다', async ({ browser }) => {
  const hana = await openAi(browser, 'song');
  await together(hana);
  await ask(hana, '비 오는 날 어디 가요?');
  await expect(answers(hana)).toHaveCount(1);
  const jisu = await openAi(browser, 'hoyabom');
  await together(jisu);
  await jisu.getByTestId('ai-chat-open').click();
  await expect(answers(jisu)).toHaveCount(1);
  await jisu.getByTestId('ai-chat-input').fill('쓰다 만 말');

  api.holdChat();
  await ask(hana, '환전은요?');
  await expect(hana.getByTestId('ai-chat-stop')).toBeVisible();
  await expect(jisu.getByTestId('ai-chat-status')).toHaveText('하나의 질문에 답을 쓰고 있어요…', SOON);
  await expect(questions(jisu)).toHaveCount(2);
  await expect(jisu.getByTestId('ai-chat-stop')).toHaveCount(0);
  await expect(jisu.getByTestId('ai-chat-send')).toBeDisabled();
  await jisu.getByTestId('ai-chat-list-toggle').click();
  await expect(rows(jisu)).toContainText('답을 쓰고 있어요…');
  await jisu.getByTestId('ai-chat-open').click();

  api.releaseChat();
  await expect(answers(jisu)).toHaveCount(2, SOON);
  await expect(jisu.getByTestId('ai-chat-status')).toHaveCount(0);
  await expect(jisu.getByTestId('ai-chat-input')).toHaveValue('쓰다 만 말');
  await expect(jisu.getByTestId('ai-chat-send')).toBeEnabled();
});

test('읽던 자리는 새 말이 와도 그대로고, 바뀐 것이 없으면 다시 그리지 않는다', async ({ browser }) => {
  for (let i = 0; i < 8; i += 1) {
    await askServer('together', i === 0 ? '' : 'c1', { text: `질문 ${i}`, by: 'song', name: '하나' });
  }
  const page = await openAi(browser, 'hoyabom', PEOPLE, 390);
  await together(page);
  await page.getByTestId('ai-chat-open').click();
  await expect(answers(page)).toHaveCount(8);
  await expect(answers(page).last()).toBeInViewport();

  const top = await questions(page).first().evaluate((node) => {
    const watched = window as unknown as { changes: number };
    watched.changes = 0;
    new MutationObserver((list) => {
      watched.changes += list.length;
    }).observe(node.closest('ol') as Element, { childList: true, subtree: true, characterData: true });
    node.scrollIntoView();
    return node.getBoundingClientRect().top;
  });
  await page.waitForTimeout(3500);
  expect(await page.evaluate(() => (window as unknown as { changes: number }).changes)).toBe(0);

  await askServer('together', 'c1', { text: '하나 더', by: 'song', name: '하나' });
  await expect(answers(page)).toHaveCount(9, SOON);
  expect(await questions(page).first().evaluate((node) => node.getBoundingClientRect().top)).toBe(top);
});

test('내 대화를 함께로 옮기고, 누가 지우면 모두에게서 사라진다', async ({ browser }) => {
  const hana = await openAi(browser, 'song');
  await ask(hana, '비 오는 날 어디 가요?');
  await expect(answers(hana)).toHaveCount(1);
  await hana.getByTestId('ai-chat-share').click();
  const confirm = hana.getByTestId('ai-chat-share-confirm');
  await expect(confirm).toContainText('일행 모두가 이 대화를 읽고 이어서 물을 수 있어요');
  await expect(confirm).toContainText('「나」에서 「함께」로 옮겨');
  await confirm.getByTestId('confirm-cancel').click();
  await expect(hana.getByTestId('ai-chat-mine')).toHaveAttribute('aria-pressed', 'true');
  await hana.getByTestId('ai-chat-share').click();
  await hana.getByTestId('confirm-accept').click();

  // 보던 대화가 열린 채로 쪽만 바뀌고, 바로 이어 물을 수 있다.
  await expect(hana.getByTestId('ai-chat-together')).toHaveAttribute('aria-pressed', 'true');
  await expect(hana.getByTestId('ai-chat-share')).toHaveCount(0);
  await expect(answers(hana)).toHaveCount(1);
  await ask(hana, '환전은요?');
  await expect(answers(hana)).toHaveCount(2);

  const jisu = await openAi(browser, 'hoyabom');
  await together(jisu);
  await jisu.getByTestId('ai-chat-open').click();
  // 옮기기 전에 물은 말에도 주인이 있다.
  await expect(jisu.getByTestId('ai-chat-author')).toHaveText(['하나', '하나']);

  await jisu.getByTestId('ai-chat-list-toggle').click();
  await jisu.getByTestId('ai-chat-delete').click();
  await expect(jisu.getByTestId('ai-chat-delete-confirm')).toContainText('일행 모두에게서 지워져요');
  await jisu.getByTestId('confirm-accept').click();
  await expect(jisu.getByTestId('ai-chat-empty')).toBeVisible();

  await hana.getByTestId('ai-chat-input').fill('쓰던 말');
  await expect(hana.getByTestId('ai-chat-error')).toBeVisible(SOON);
  await expect(questions(hana)).toHaveCount(0);
  await expect(hana.getByTestId('ai-chat-input')).toHaveValue('쓰던 말');
  await hana.getByTestId('ai-chat-mine').click();
  await expect(hana.getByTestId('ai-chat-empty')).toBeVisible();
});

test('고른 쪽은 시트를 닫아도 기억하고, 쓰던 말은 쪽마다 따로다', async ({ browser }) => {
  const page = await openAi(browser, 'song');
  await expect(page.getByTestId('ai-chat-mine')).toHaveAttribute('aria-pressed', 'true');
  await ask(page, '환전은요?');
  await expect(answers(page)).toHaveCount(1);
  await page.getByTestId('ai-chat-input').fill('혼자 쓰던 말');
  await together(page);
  await expect(page.getByTestId('ai-chat-input')).toHaveValue('');
  await page.getByTestId('ai-chat-input').fill('함께 쓰던 말');

  await page.getByTestId('sheet-close').click();
  await page.getByTestId('ai-ask-open').click();
  await expect(page.getByTestId('ai-chat-together')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('ai-chat-input')).toHaveValue('함께 쓰던 말');

  // 목록이 먼저 열려도, 새 대화를 띄우면 쓰던 말이 그대로 있고 바로 이어 칠 수 있다.
  await page.getByTestId('ai-chat-mine').click();
  await expect(rows(page)).toHaveCount(1);
  await page.getByTestId('ai-chat-new').click();
  await expect(page.getByTestId('ai-chat-input')).toHaveValue('혼자 쓰던 말');
  await expect(page.getByTestId('ai-chat-input')).toBeFocused();
});

test('제목을 바꾸면 이어 물어도 그대로고, 목록의 순서도 바뀌지 않는다', async ({ browser }) => {
  await askServer('song', '', { text: '먼저 물은 것' });
  await askServer('song', '', { text: '나중에 물은 것' });
  const page = await openAi(browser, 'song');
  await expect(rows(page)).toHaveCount(2);
  const old = rows(page).filter({ hasText: '먼저 물은 것' });
  await old.getByTestId('ai-chat-rename').click();
  const input = page.getByTestId('ai-chat-title-input');
  await expect(input).toHaveValue('먼저 물은 것');
  await input.fill('  ');
  await expect(page.getByTestId('ai-chat-title-save')).toBeDisabled();
  await input.fill('오사카 맛집');
  // 한글을 짓는 중의 Enter는 저장이 아니다.
  await input.dispatchEvent('keydown', { key: 'Enter', isComposing: true });
  await input.dispatchEvent('keydown', { key: 'Enter', keyCode: 229 });
  await expect(page.getByTestId('ai-chat-title')).toBeVisible();
  await input.press('Enter');
  await expect(page.getByTestId('ai-chat-title')).toHaveCount(0);
  await expect(rows(page).nth(1)).toContainText('오사카 맛집');

  await rows(page).nth(1).getByTestId('ai-chat-open').click();
  await ask(page, '이어서 물을게요');
  await expect(answers(page)).toHaveCount(2);
  await page.getByTestId('ai-chat-list-toggle').click();
  await expect(rows(page).first()).toContainText('오사카 맛집');

  // 답을 쓰는 중에는 바꾸지 못한다 — 이유를 말하고 쓰던 제목은 남긴다.
  await page.getByTestId('ai-chat-open').first().click();
  api.holdChat();
  await ask(page, '하나 더요');
  await expect(page.getByTestId('ai-chat-live')).toBeVisible();
  await page.getByTestId('ai-chat-list-toggle').click();
  await rows(page).first().getByTestId('ai-chat-rename').click();
  await input.fill('다른 제목');
  await page.getByTestId('ai-chat-title-save').click();
  await expect(page.getByTestId('ai-chat-title-error')).toContainText('아직 답을 쓰고 있어요');
  await expect(input).toHaveValue('다른 제목');
  api.releaseChat();
  await page.getByTestId('ai-chat-title-save').click();
  await expect(rows(page).first()).toContainText('다른 제목');
});

test('듣고 있던 답은 목록에 다녀와도 끊기지 않는다', async ({ browser }) => {
  const page = await openAi(browser, 'song');
  api.holdChat();
  await ask(page, '비 오는 날 어디 가요?');
  await expect(page.getByTestId('ai-chat-live')).toContainText('비 오는');
  await page.getByTestId('ai-chat-list-toggle').click();
  await expect(rows(page)).toContainText('답을 쓰고 있어요…');
  await page.getByTestId('ai-chat-open').click();
  await expect(page.getByTestId('ai-chat-live')).toContainText('비 오는');
  api.releaseChat();
  await expect(answers(page)).toHaveCount(1);
});

test('혼자 가는 여행에는 「함께」가 없다', async ({ browser }) => {
  const page = await openAi(browser, 'song', { song: { label: '하나' }, hoyabom: { label: '지수', left: true } });
  await ask(page, '환전은요?');
  await expect(answers(page)).toHaveCount(1);
  await expect(page.getByTestId('ai-chat-together')).toHaveCount(0);
  await expect(page.getByTestId('ai-chat-share')).toHaveCount(0);
  await expect(page.getByTestId('ai-chat-list-toggle')).toBeVisible();
});

for (const width of [320, 390, 1024]) {
  test(`${width}px — 긴 이름과 긴 말에도 옆으로 넘치지 않는다`, async ({ browser }) => {
    const text = `https://example.com/${'a'.repeat(120)} 여기 어때요? 역에서 가까운지도 궁금해요`;
    await askServer('together', '', { text, by: 'p3', name: LONG_NAME });
    await askServer('song', '', { text });
    const page = await openAi(browser, 'song', PEOPLE, width);

    const spill = () =>
      page.getByTestId('ai-chat').evaluate((sheet) =>
        [...sheet.querySelectorAll<HTMLElement>('*')]
          .filter((node) => node.getBoundingClientRect().right > sheet.getBoundingClientRect().right + 0.5)
          .concat([...sheet.querySelectorAll<HTMLElement>('.overflow-y-auto')].filter((n) => n.scrollWidth > n.clientWidth))
          .map((node) => node.outerHTML.slice(0, 120)),
      );

    // 내 대화: 단추 셋이 한 줄에 서고, 서로 겹치지 않는다.
    await expect(rows(page)).toHaveCount(1);
    expect(await spill()).toEqual([]);
    const title = await page.getByTestId('ai-chat-open').locator('span').first().boundingBox();
    expect(title?.width).toBeGreaterThan(160);
    await page.getByTestId('ai-chat-open').click();
    await expect(answers(page)).toHaveCount(1);
    expect(await spill()).toEqual([]);
    const bar = await Promise.all(
      ['ai-chat-list-toggle', 'ai-chat-share', 'ai-chat-new'].map((id) => page.getByTestId(id).boundingBox()),
    );
    expect(new Set(bar.map((box) => box?.y)).size).toBe(1);
    expect(bar.every((box, i) => i === 0 || (bar[i - 1]?.x ?? 0) + (bar[i - 1]?.width ?? 0) <= (box?.x ?? 0))).toBe(true);

    await together(page);
    await page.getByTestId('ai-chat-open').click();
    await expect(page.getByTestId('ai-chat-author')).toHaveText(LONG_NAME);
    api.holdChat();
    void askServer('together', 'c1', { text: '또', by: 'p3', name: LONG_NAME });
    await expect(page.getByTestId('ai-chat-status')).toContainText(`${LONG_NAME}의 질문에`, SOON);
    expect(await spill()).toEqual([]);
    api.releaseChat();
  });
}
