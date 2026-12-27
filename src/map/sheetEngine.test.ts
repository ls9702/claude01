import { describe, expect, it } from 'vitest';
import { choseGoogle, engineToStore, sheetEngine } from './sheetEngine';

describe('sheetEngine', () => {
  it('필드가 없는 시트는 구글이다 — 옛 시트도 마찬가지다', () => {
    expect(sheetEngine({})).toBe('google');
    expect(sheetEngine({ mapEngine: undefined })).toBe('google');
  });

  it("사람이 고른 'osm'만 OSM이고, 옛 'google' 값도 계속 읽는다", () => {
    expect(sheetEngine({ mapEngine: 'osm' })).toBe('osm');
    expect(sheetEngine({ mapEngine: 'google' })).toBe('google');
  });

  it('일정표가 없으면 구글이다', () => {
    expect(sheetEngine(undefined)).toBe('google');
  });

  it('모르는 값이 와도 지도는 뜬다 — 기본으로 읽는다', () => {
    expect(sheetEngine({ mapEngine: 'mapbox' as never })).toBe('google');
  });
});

describe('choseGoogle', () => {
  it("적혀 있는 'google'에만 참이다 — 기본값은 고른 것이 아니다", () => {
    expect(choseGoogle({ mapEngine: 'google' })).toBe(true);
    expect(choseGoogle({})).toBe(false);
    expect(choseGoogle({ mapEngine: 'osm' })).toBe(false);
    expect(choseGoogle(undefined)).toBe(false);
  });
});

describe('engineToStore', () => {
  it('OSM만 적고 구글은 비워 둔다 — 다시 읽으면 고른 그대로다', () => {
    expect(engineToStore('osm')).toBe('osm');
    expect(engineToStore('google')).toBeUndefined();
    for (const choice of ['osm', 'google'] as const) {
      expect(sheetEngine({ mapEngine: engineToStore(choice) })).toBe(choice);
    }
  });
});
