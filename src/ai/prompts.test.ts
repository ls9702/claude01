import { describe, expect, it } from 'vitest';
import { emptyWorkspace, type GeoPoint, type Workspace } from '../types/models';
import {
  MAX_CONTEXT_CARDS,
  MAX_PROMPT_CHARS,
  MAX_REVIEW_DAYS,
  MAX_USER_TEXT,
  SUGGEST_SCHEMA,
  MAX_CHAT_CARDS_PER_COLUMN,
  MAX_CHAT_CONTEXT_CHARS,
  buildChatContext,
  buildSheetContext,
  buildSuggestPrompt,
  parseSuggestions,
  truncate,
} from './prompts';

const AT = 1_760_000_000_000;

const NAMBA: GeoPoint = { lat: 34.6659, lng: 135.5011 };
const UMEDA: GeoPoint = { lat: 34.7025, lng: 135.4959 };

/**
 * One trip, two columns, one sheet with one day — the smallest workspace every
 * builder in this file can be pointed at.
 */
function scaffold(): Workspace {
  const ws = emptyWorkspace();
  ws.trips.t1 = {
    id: 't1',
    title: '오사카',
    currency: 'KRW',
    columnOrder: ['c-see', 'c-eat'],
    sheetOrder: ['s1'],
    createdAt: AT,
    updatedAt: AT,
  };
  ws.columns['c-see'] = {
    id: 'c-see',
    tripId: 't1',
    name: '볼거리',
    color: 'emerald',
    icon: '🎡',
    cardOrder: [],
    createdAt: AT,
    updatedAt: AT,
  };
  ws.columns['c-eat'] = {
    id: 'c-eat',
    tripId: 't1',
    name: '식사',
    color: 'amber',
    icon: '🍽️',
    cardOrder: [],
    createdAt: AT,
    updatedAt: AT,
  };
  ws.sheets.s1 = {
    id: 's1',
    tripId: 't1',
    name: '플랜 A',
    dayOrder: ['d1'],
    createdAt: AT,
    updatedAt: AT,
  };
  ws.days.d1 = { id: 'd1', tripId: 't1', sheetId: 's1', date: '2026-04-02', createdAt: AT, updatedAt: AT };
  return ws;
}

/** Adds a card to a column and returns its id. */
function addCard(
  ws: Workspace,
  columnId: string,
  id: string,
  title: string,
  extra: Partial<Workspace['cards'][string]> = {},
): string {
  ws.cards[id] = {
    id,
    tripId: 't1',
    columnId,
    title,
    createdAt: AT,
    updatedAt: AT,
    ...extra,
  };
  ws.columns[columnId].cardOrder = [...ws.columns[columnId].cardOrder, id];
  return id;
}

/** Places a card on `d1`. */
function place(ws: Workspace, id: string, cardId: string, startMin: number, durationMin: number) {
  ws.entries[id] = {
    id,
    tripId: 't1',
    cardId,
    dayId: 'd1',
    startMin,
    durationMin,
    createdAt: AT,
    updatedAt: AT,
  };
}

describe('truncate', () => {
  it('leaves anything short enough alone', () => {
    expect(truncate('짧다', 10)).toBe('짧다');
  });

  it('marks the cut with a single ellipsis and never exceeds the cap', () => {
    const cut = truncate('가나다라마바사', 4);
    expect(cut.length).toBeLessThanOrEqual(4);
    expect(cut.endsWith('…')).toBe(true);
  });

  it('trims before measuring, so whitespace never costs a character', () => {
    expect(truncate('   여백   ', 10)).toBe('여백');
  });

  it('answers empty for a non-positive cap rather than a lone ellipsis', () => {
    expect(truncate('아무거나', 0)).toBe('');
  });
});

describe('buildSuggestPrompt', () => {
  it('names the trip, the columns with their icons, and the wish', () => {
    const ws = scaffold();
    addCard(ws, 'c-see', 'k1', '유니버설');

    const prompt = buildSuggestPrompt(ws, 't1', '라멘과 건담을 좋아해요', 2);

    expect(prompt).toContain('오사카');
    expect(prompt).toContain('🎡 볼거리');
    expect(prompt).toContain('🍽️ 식사');
    expect(prompt).toContain('유니버설');
    expect(prompt).toContain('라멘과 건담을 좋아해요');
    expect(prompt).toContain('5~8개');
  });

  it('names the 목적지 in full when the trip has one (M12)', () => {
    const ws = scaffold();
    ws.trips.t1.destination = { lat: 34.69, lng: 135.5, address: '오사카시, 오사카부, 일본' };

    const prompt = buildSuggestPrompt(ws, 't1', '', 2);
    expect(prompt).toContain('여행지: 오사카시, 오사카부, 일본');

    // No destination → no line at all, not an empty one.
    expect(buildSuggestPrompt(scaffold(), 't1', '', 2)).not.toContain('여행지:');
  });

  it('says the board is empty rather than printing an empty list', () => {
    const prompt = buildSuggestPrompt(scaffold(), 't1', '', 2);
    expect(prompt).toContain('보드가 아직 비어 있어요');
    expect(prompt).toContain('특별히 말한 취향은 없어요');
  });

  it(`shows at most ${MAX_CONTEXT_CARDS} existing titles`, () => {
    const ws = scaffold();
    for (let i = 0; i < MAX_CONTEXT_CARDS + 20; i += 1) {
      addCard(ws, 'c-see', `k${i}`, `장소${i}`);
    }

    const prompt = buildSuggestPrompt(ws, 't1', '', 2);
    expect(prompt).toContain(`${MAX_CONTEXT_CARDS}개, 중복 금지`);
    expect(prompt).not.toContain('장소35');
  });

  it('lists a repeated title once', () => {
    const ws = scaffold();
    addCard(ws, 'c-see', 'k1', '도톤보리');
    addCard(ws, 'c-eat', 'k2', '도톤보리');

    const prompt = buildSuggestPrompt(ws, 't1', '', 2);
    expect(prompt).toContain('(1개, 중복 금지)');
  });

  it('caps a runaway wish and then the whole prompt', () => {
    const ws = scaffold();
    const prompt = buildSuggestPrompt(ws, 't1', '먹'.repeat(MAX_USER_TEXT * 4), 2);

    expect(prompt.length).toBeLessThanOrEqual(MAX_PROMPT_CHARS);
  });

  it('survives an unknown trip', () => {
    const prompt = buildSuggestPrompt(emptyWorkspace(), undefined, '아무거나', 2);
    expect(prompt).toContain('(칸 없음)');
    expect(prompt).toContain('아무거나');
  });
});

describe('SUGGEST_SCHEMA', () => {
  it('requires a title and a columnName on every row', () => {
    expect(SUGGEST_SCHEMA.required).toEqual(['suggestions']);
    expect(SUGGEST_SCHEMA.properties.suggestions.items.required).toEqual(['title', 'columnName']);
  });
});

describe('parseSuggestions', () => {
  it('reads the rows the schema promised', () => {
    const rows = parseSuggestions({
      suggestions: [
        { title: '라멘 골목', columnName: '식사', memo: '한 줄', durationMin: 60, budget: 12000 },
      ],
    });

    expect(rows).toEqual([
      { title: '라멘 골목', columnName: '식사', memo: '한 줄', durationMin: 60, budget: 12000 },
    ]);
  });

  it('이미 낸 돈을 예산과 따로 읽는다', () => {
    const [row] = parseSuggestions({
      suggestions: [{ title: '호텔', columnName: '숙소', paid: 311792 }],
    });
    expect(row).toMatchObject({ paid: 311792 });
    expect(row.budget).toBeUndefined();
  });

  it('지도에서 찾을 이름과 주소를 읽고, 빈 것은 없는 것으로 친다', () => {
    const rows = parseSuggestions({
      suggestions: [
        { title: '카페 슈', columnName: '식사', place: ' cafe SHU ', address: '別府市楠町19-15' },
        { title: '산책', columnName: '볼거리', place: ' ', address: 7 },
      ],
    });
    expect(rows[0]).toMatchObject({ place: 'cafe SHU', address: '別府市楠町19-15' });
    expect(rows[1].place).toBeUndefined();
    expect(rows[1].address).toBeUndefined();
  });

  it('drops rows with no usable title', () => {
    const rows = parseSuggestions({ suggestions: [{ columnName: '식사' }, { title: '  ' }, null, 7] });
    expect(rows).toEqual([]);
  });

  it('keeps a row whose optional fields are the wrong type, minus those fields', () => {
    const rows = parseSuggestions({
      suggestions: [{ title: '건담베이스', columnName: 7, durationMin: '90', budget: -5 }],
    });

    expect(rows).toEqual([
      { title: '건담베이스', columnName: '', memo: undefined, durationMin: undefined, budget: undefined },
    ]);
  });

  it('answers empty for anything that is not `{suggestions: []}`', () => {
    expect(parseSuggestions(null)).toEqual([]);
    expect(parseSuggestions('문자열')).toEqual([]);
    expect(parseSuggestions({ suggestions: '아니요' })).toEqual([]);
  });
});

describe('buildSheetContext', () => {
  it('serializes each entry as a time range with its title', () => {
    const ws = scaffold();
    place(ws, 'e1', addCard(ws, 'c-see', 'k1', '유니버설'), 540, 180);
    place(ws, 'e2', addCard(ws, 'c-eat', 'k2', '점심'), 780, 60);

    const prompt = buildSheetContext(ws, 's1');

    expect(prompt).toContain('플랜 A');
    expect(prompt).toContain('09:00–12:00 유니버설');
    expect(prompt).toContain('13:00–14:00 점심');
  });

  it('states the 05시 window rule in the header, so 새벽 일정 is not read as a mistake', () => {
    const prompt = buildSheetContext(scaffold(), 's1');
    expect(prompt).toContain(
      '(하루는 05:00에 시작해 다음 날 05:00에 끝나요. 목록 끝의 05시 이전 시각은 다음 날 새벽이에요.)',
    );
    // 여행·일정표 이름 바로 아래, 첫 일자보다 위에 있어야 규칙으로 읽힌다.
    expect(prompt.indexOf('하루는 05:00에')).toBeLessThan(prompt.indexOf('[1일차'));
  });

  it('marks whether a card has a location', () => {
    const ws = scaffold();
    place(ws, 'e1', addCard(ws, 'c-see', 'k1', '난바', { location: NAMBA }), 540, 60);
    place(ws, 'e2', addCard(ws, 'c-eat', 'k2', '점심'), 720, 60);

    const prompt = buildSheetContext(ws, 's1');
    expect(prompt).toContain('난바 (위치 있음)');
    expect(prompt).toContain('점심 (위치 없음)');
  });

  it('adds the straight-line gap between two located stops', () => {
    const ws = scaffold();
    place(ws, 'e1', addCard(ws, 'c-see', 'k1', '난바', { location: NAMBA }), 540, 60);
    place(ws, 'e2', addCard(ws, 'c-see', 'k2', '우메다', { location: UMEDA }), 660, 60);

    const prompt = buildSheetContext(ws, 's1');
    expect(prompt).toMatch(/→ 다음 장소까지 직선 4\.1km, 사이 시간 1시간/);
  });

  it('calls an overlap an overlap instead of a negative duration', () => {
    const ws = scaffold();
    place(ws, 'e1', addCard(ws, 'c-see', 'k1', '난바', { location: NAMBA }), 540, 120);
    place(ws, 'e2', addCard(ws, 'c-see', 'k2', '우메다', { location: UMEDA }), 600, 60);

    expect(buildSheetContext(ws, 's1')).toContain('-60분(겹침)');
  });

  it('says a day is empty rather than leaving a bare heading', () => {
    expect(buildSheetContext(scaffold(), 's1')).toContain('(비어 있음)');
  });

  it('reports the sheet totals', () => {
    const ws = scaffold();
    place(ws, 'e1', addCard(ws, 'c-see', 'k1', '유니버설', { budget: 90000 }), 540, 180);

    const prompt = buildSheetContext(ws, 's1');
    expect(prompt).toContain('예산 합계 90,000원');
    expect(prompt).toContain('지출 합계 0원');
  });

  it(`stops after ${MAX_REVIEW_DAYS} days and says how many it skipped`, () => {
    const ws = scaffold();
    const dayOrder: string[] = [];
    for (let i = 0; i < MAX_REVIEW_DAYS + 3; i += 1) {
      const id = `dd${i}`;
      ws.days[id] = { id, tripId: 't1', sheetId: 's1', label: `${i}호`, createdAt: AT, updatedAt: AT };
      dayOrder.push(id);
    }
    ws.sheets.s1.dayOrder = dayOrder;

    const prompt = buildSheetContext(ws, 's1');
    expect(prompt).toContain('(이하 3일 생략)');
  });

  it('answers empty for an unknown sheet, so the caller can refuse to ask', () => {
    expect(buildSheetContext(scaffold(), undefined)).toBe('');
    expect(buildSheetContext(scaffold(), 'nope')).toBe('');
  });

  it('stays inside the cap for a big sheet', () => {
    const ws = scaffold();
    const dayOrder: string[] = [];
    for (let d = 0; d < MAX_REVIEW_DAYS; d += 1) {
      const dayId = `dd${d}`;
      ws.days[dayId] = { id: dayId, tripId: 't1', sheetId: 's1', createdAt: AT, updatedAt: AT };
      dayOrder.push(dayId);
      for (let e = 0; e < 8; e += 1) {
        const cardId = addCard(ws, 'c-see', `k${d}-${e}`, `아주 긴 카드 제목 ${d}-${e}`);
        ws.entries[`e${d}-${e}`] = {
          id: `e${d}-${e}`,
          tripId: 't1',
          cardId,
          dayId,
          startMin: 480 + e * 60,
          durationMin: 45,
          createdAt: AT,
          updatedAt: AT,
        };
      }
    }
    ws.sheets.s1.dayOrder = dayOrder;

    expect(buildSheetContext(ws, 's1').length).toBeLessThanOrEqual(MAX_CHAT_CONTEXT_CHARS);
  });
});

describe('buildChatContext', () => {
  // 2026-04-02은 목요일이다.
  const NOW = new Date(2026, 3, 2, 9, 0);

  it('오늘 날짜와 요일을 먼저 말한다', () => {
    expect(buildChatContext(scaffold(), 't1', 's1', 2, NOW).split('\n')[0]).toBe(
      '오늘: 2026-04-02 (목)',
    );
  });

  it('여행이 없으면 없다고 말한다', () => {
    expect(buildChatContext(scaffold(), undefined, undefined, 2, NOW)).toContain('고른 여행이 없어요');
  });

  it('여행지, 칸마다의 카드, 보고 있는 일정표를 싣는다', () => {
    const ws = scaffold();
    ws.trips.t1.destination = { lat: 34.69, lng: 135.5, address: '오사카시, 오사카부, 일본' };
    place(ws, 'e1', addCard(ws, 'c-see', 'k1', '유니버설'), 540, 180);
    const context = buildChatContext(ws, 't1', 's1', 2, NOW);
    expect(context).toContain('여행지: 오사카시, 오사카부, 일본');
    expect(context).toContain('- 볼거리: 유니버설');
    expect(context).toContain('- 식사: (카드 없음)');
    expect(context).toContain('09:00–12:00 유니버설');
  });

  it('일행의 수와 체크리스트 칸을 말한다', () => {
    const ws = scaffold();
    ws.columns['c-eat'].todo = true;
    const context = buildChatContext(ws, 't1', 's1', 3, NOW);
    expect(context).toContain('일행: 3명');
    expect(context).toContain('- 식사 (체크리스트): (카드 없음)');
    expect(context).toContain('- 볼거리: ');
  });

  it('위치가 없는 카드를 따로 말하고, 체크리스트와 공항이 있는 항공편은 뺀다', () => {
    const ws = scaffold();
    addCard(ws, 'c-see', 'k1', '유니버설', { location: NAMBA });
    addCard(ws, 'c-see', 'k2', '카페 슈');
    addCard(ws, 'c-eat', 'k3', '환전');
    expect(buildChatContext(ws, 't1', 's1', 2, NOW)).toContain('위치가 없는 카드: 카페 슈, 환전');
    ws.columns['c-eat'].todo = true;
    expect(buildChatContext(ws, 't1', 's1', 2, NOW)).toContain('위치가 없는 카드: 카페 슈\n');
    ws.cards.k2.location = NAMBA;
    expect(buildChatContext(ws, 't1', 's1', 2, NOW)).not.toContain('위치가 없는 카드');
  });

  it('메모·코멘트는 싣지 않는다', () => {
    const ws = scaffold();
    addCard(ws, 'c-see', 'k1', '유니버설', {
      memo: '예약번호 ABC123',
      comments: [{ id: 'm1', text: '비밀 이야기', at: AT }],
    });
    const context = buildChatContext(ws, 't1', 's1', 2, NOW);
    expect(context).not.toContain('ABC123');
    expect(context).not.toContain('비밀');
  });

  it('카드가 많으면 세어서 줄이고, 다른 여행의 일정표는 싣지 않는다', () => {
    const ws = scaffold();
    for (let i = 0; i < MAX_CHAT_CARDS_PER_COLUMN + 7; i += 1) addCard(ws, 'c-see', `k${i}`, `장소${i}`);
    ws.sheets.s1.tripId = 'other';
    const context = buildChatContext(ws, 't1', 's1', 2, NOW);
    expect(context).toContain('외 7개');
    expect(context).not.toContain('플랜 A');
  });
});
