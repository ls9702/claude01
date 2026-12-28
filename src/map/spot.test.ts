import { describe, expect, it, vi } from 'vitest';
import type { PlaceCandidate } from '../ai/aiPlaces';
import type { GeoPoint } from '../types/models';
import type { SmartSearchResult } from './placeSearch';
import { findSpot, type SpotDeps } from './spot';

const BEPPU: GeoPoint = { lat: 33.2796, lng: 131.5006, address: '벳푸시, 오이타현, 일본' };
const SHU: PlaceCandidate = { name: '카페 슈', lat: 33.2776, lng: 131.5049, refined: true };
const TOKYO: PlaceCandidate = { name: 'cafe SHU', lat: 35.68, lng: 139.76, refined: true };

const NOTHING: SmartSearchResult = { results: [], source: 'osm' };

function deps(overrides: Partial<SpotDeps> = {}): SpotDeps {
  return {
    hasGoogle: () => true,
    googleSearch: vi.fn(async () => [SHU]),
    search: vi.fn(async () => NOTHING),
    ...overrides,
  };
}

describe('findSpot — 구글이 기본', () => {
  it('이름과 주소를 함께 구글에 묻고, 답이 오면 다른 곳에는 묻지 않는다', async () => {
    const d = deps();
    expect(await findSpot({ place: 'cafe SHU', address: '別府市楠町19-15' }, BEPPU, d)).toBe(SHU);
    expect(d.googleSearch).toHaveBeenCalledTimes(1);
    expect(d.googleSearch).toHaveBeenCalledWith('cafe SHU, 別府市楠町19-15', BEPPU);
    expect(d.search).not.toHaveBeenCalled();
  });

  it('주소까지 넣어 못 찾으면 이름만으로 한 번 더 묻는다', async () => {
    const googleSearch = vi.fn(async (query: string) => (query === 'cafe SHU' ? [SHU] : []));
    expect(
      await findSpot({ place: 'cafe SHU', address: '없는 주소 1' }, BEPPU, deps({ googleSearch })),
    ).toBe(SHU);
  });

  it('주소만 있어도 찾는다', async () => {
    const d = deps();
    expect(await findSpot({ address: '別府市楠町19-15' }, BEPPU, d)).toBe(SHU);
    expect(d.googleSearch).toHaveBeenCalledWith('別府市楠町19-15', BEPPU);
  });

  it('이름만으로 찾은 먼 곳은 건너뛰고, 주소로 찾은 먼 곳은 믿는다', async () => {
    const both = deps({ googleSearch: vi.fn(async () => [TOKYO, SHU]) });
    expect(await findSpot({ place: 'cafe SHU' }, BEPPU, both)).toBe(SHU);
    const far = deps({ googleSearch: vi.fn(async () => [TOKYO]) });
    expect(await findSpot({ place: 'cafe SHU' }, BEPPU, far)).toBeNull();
    expect(await findSpot({ place: 'cafe SHU', address: '東京都千代田区1-1' }, BEPPU, far)).toBe(TOKYO);
    expect(await findSpot({ place: 'cafe SHU' }, undefined, far)).toBe(TOKYO);
  });

  it('찾을 말이 없으면 아무 데도 묻지 않는다', async () => {
    const d = deps();
    expect(await findSpot({ place: ' ' }, BEPPU, d)).toBeNull();
    expect(d.googleSearch).not.toHaveBeenCalled();
  });
});

describe('findSpot — 구글을 못 쓸 때', () => {
  it.each([
    ['키가 없으면', { hasGoogle: () => false }],
    ['구글이 모르면', { googleSearch: async () => [] }],
    ['구글이 실패하면', { googleSearch: async () => Promise.reject(new Error('거절')) }],
  ])('%s 다음 계단으로 간다', async (_name, overrides: Partial<SpotDeps>) => {
    const search = vi.fn(async (): Promise<SmartSearchResult> => ({ results: [SHU], source: 'ai' }));
    const spot = { place: 'cafe SHU', address: '別府市楠町19-15' };
    expect(await findSpot(spot, BEPPU, deps({ ...overrides, search }))).toBe(SHU);
    const [query, options] = search.mock.calls[0] as unknown as Parameters<SpotDeps['search']>;
    expect(query).toBe('cafe SHU');
    expect(options.destination).toBe('別府市楠町19-15');
    // 구글에는 이미 물었다. 같은 질문을 두 번 하지 않는다.
    expect(options.deps?.hasGoogle?.()).toBe(false);
  });

  it('지도가 확인하지 못한 AI의 좌표는 쓰지 않는다', async () => {
    const search = async (): Promise<SmartSearchResult> => ({
      results: [{ ...SHU, refined: false }],
      source: 'ai',
    });
    const spot = { place: 'cafe SHU' };
    expect(await findSpot(spot, BEPPU, deps({ hasGoogle: () => false, search }))).toBeNull();
  });

  it('모두 실패하면 던지지 않고 못 찾았다고 한다', async () => {
    const search = async () => Promise.reject(new Error('오프라인'));
    const spot = { place: 'cafe SHU' };
    expect(await findSpot(spot, BEPPU, deps({ hasGoogle: () => false, search }))).toBeNull();
  });
});
