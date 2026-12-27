import { describe, expect, it } from 'vitest';
import { fitCapPoints } from './fitCap';

const OSAKA = { lat: 34.6659, lng: 135.5013 };

/** 구글이 이 가로 범위에 고를 배율 — 정수 배율(래스터 지도) 기준. */
const zoomFor = (points: { lng: number }[], usablePx: number): number => {
  const lngs = points.map((point) => point.lng);
  const span = Math.max(...lngs) - Math.min(...lngs);
  return Math.floor(Math.log2((usablePx * 360) / (256 * span)));
};

describe('fitCapPoints', () => {
  it('핀 하나는 정한 배율까지만 — 폰에서도 데스크톱에서도 같다', () => {
    for (const width of [326, 358, 1248]) {
      const extra = fitCapPoints([OSAKA], width, 48, 15);
      expect(extra).toHaveLength(2);
      expect(zoomFor([OSAKA, ...extra], width - 96)).toBe(15);
      // 핀이 한가운데에 남는다.
      expect((extra[0].lng + extra[1].lng) / 2).toBeCloseTo(OSAKA.lng, 9);
      expect(extra[0].lat).toBe(OSAKA.lat);
    }
  });

  it('같은 자리에 둘이 서도 마찬가지다', () => {
    const extra = fitCapPoints([OSAKA, { ...OSAKA }], 358, 48, 15);
    expect(zoomFor([OSAKA, ...extra], 358 - 96)).toBe(15);
  });

  it('이미 넓게 흩어진 핀들은 건드리지 않는다', () => {
    expect(fitCapPoints([OSAKA, { lat: 34.98, lng: 135.77 }], 1248, 48, 15)).toEqual([]);
  });

  it('맞출 것이 없으면 더할 것도 없고, 폭을 아직 몰라도 던지지 않는다', () => {
    expect(fitCapPoints([], 358, 48, 15)).toEqual([]);
    expect(fitCapPoints([OSAKA], 0, 48, 15)).toHaveLength(2);
  });
});
