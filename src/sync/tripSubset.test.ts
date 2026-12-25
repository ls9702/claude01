import { describe, expect, it } from 'vitest';
import { emptyWorkspace, type Workspace } from '../types/models';
import { onlyTrips, tripChoices } from './tripSubset';

/** 오사카(o)와 제주(j)가 함께 든 워크스페이스. 이름은 전부 자기 여행의 글자로 시작한다. */
function two(): Workspace {
  const row = (trip: string, more: object = {}) => ({ id: `${trip}1`, tripId: trip, ...more });
  const pair = (more: (trip: string) => object = () => ({})) => ({
    o1: row('o', more('o')),
    j1: row('j', more('j')),
  });
  return {
    ...emptyWorkspace(),
    trips: { o: { id: 'o', title: '오사카', createdAt: 1 }, j: { id: 'j', title: '제주', createdAt: 2 } },
    sheets: pair(),
    columns: pair(),
    cards: pair((trip) => ({ title: trip })),
    days: pair(),
    entries: pair(),
    memos: pair(),
    drawPages: pair(),
    tombstones: [{ id: 'x', entity: 'card', deletedAt: 1 }],
    seenBy: { song: 1, 'memo:o:song': 2, 'memo:j:song': 3, 'card:o1:song': 4, 'card:j1:song': 5 },
  } as unknown as Workspace;
}

describe('onlyTrips', () => {
  it('고른 여행에 딸린 것만 남긴다', () => {
    const got = onlyTrips(two(), new Set(['o']));
    for (const map of [got.sheets, got.columns, got.cards, got.days, got.entries, got.memos, got.drawPages]) {
      expect(Object.keys(map ?? {})).toEqual(['o1']);
    }
    expect(Object.keys(got.trips)).toEqual(['o']);
    expect(got.seenBy).toEqual({ song: 1, 'memo:o:song': 2, 'card:o1:song': 4 });
    expect(got.tombstones).toHaveLength(1);
    expect(JSON.stringify(got)).not.toContain('제주');
  });

  it('전부 고르면 손대지 않는다', () => {
    const ws = two();
    expect(onlyTrips(ws, new Set(['o', 'j']))).toBe(ws);
  });

  it('없던 칸은 만들지 않는다', () => {
    const { memos: _memos, drawPages: _pages, seenBy: _seen, ...old } = two();
    const got = onlyTrips(old as Workspace, new Set(['o']));
    expect('memos' in got || 'drawPages' in got || 'seenBy' in got).toBe(false);
  });
});

describe('tripChoices', () => {
  it('처음 보는 여행이 섞인 파일만 묻는다', () => {
    const ws = two();
    expect(tripChoices(emptyWorkspace(), ws)?.map((c) => [c.title, c.cards, c.here])).toEqual([
      ['제주', 1, false],
      ['오사카', 1, false],
    ]);
    expect(tripChoices(onlyTrips(ws, new Set(['o'])), ws)?.map((c) => c.here)).toEqual([false, true]);
    expect(tripChoices(ws, ws)).toBeNull();
    expect(tripChoices(emptyWorkspace(), onlyTrips(ws, new Set(['o'])))).toBeNull();
  });
});
