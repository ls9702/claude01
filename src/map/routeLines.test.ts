import { describe, expect, it } from 'vitest';
import type { RoutePoint } from './googleRoutes';
import {
  arrowSpacing,
  chipSpots,
  LANE_PX,
  laneOffsets,
  LEG_HEX,
  legHex,
  legLook,
  pathLengthPx,
  pointAlong,
  shiftPath,
} from './routeLines';

/** 벳푸 큰길에서 동쪽·북쪽으로 이만큼 떨어진 자리, m. */
const at = (east: number, north: number): RoutePoint => ({
  lat: 33.28 + north / 110_574,
  lng: 131.505 + east / (111_320 * Math.cos((33.28 * Math.PI) / 180)),
});
const ZOOM = 17;

describe('구간의 색과 모양', () => {
  it('색은 돌아가며 바뀌고, 한 바퀴를 돌아도 이웃과 다르다', () => {
    expect(new Set(LEG_HEX).size).toBe(6);
    expect(legHex(6)).toBe(legHex(0));
    expect(legHex(5)).not.toBe(legHex(6));
  });

  it('걷기만 점선이고, 답이 없으면 모르는 길이다', () => {
    const answer = { path: [], durationSec: 0, distanceMeters: 0 };
    expect(legLook({ ...answer, mode: 'WALK' })).toBe('walk');
    expect(legLook({ ...answer, mode: 'DRIVE' })).toBe('ride');
    expect(legLook({ ...answer, mode: 'TRANSIT' })).toBe('ride');
    expect(legLook(undefined)).toBe('unknown');
  });
});

describe('shiftPath', () => {
  it('가는 방향의 오른쪽으로 화면의 픽셀만큼 비킨다', () => {
    const north = [at(0, 0), at(0, 300)];
    const [start] = shiftPath(north, 8, ZOOM);
    expect(start.lng).toBeGreaterThan(north[0].lng);
    expect(start.lat).toBeCloseTo(north[0].lat, 9);
    expect(pathLengthPx([north[0], start], ZOOM)).toBeCloseTo(8, 6);
    // 남쪽으로 갈 때의 오른쪽은 서쪽이다.
    expect(shiftPath([...north].reverse(), 8, ZOOM)[0].lng).toBeLessThan(north[0].lng);
  });

  it('꺾인 길에서도 두 변과의 사이가 그대로다', () => {
    const corner = shiftPath([at(0, 0), at(0, 200), at(200, 200)], 8, ZOOM)[1];
    // 북으로 가다 동으로 꺾으면 오른쪽은 안쪽 — 동쪽이자 남쪽이다.
    expect(pathLengthPx([at(0, 200), corner], ZOOM)).toBeCloseTo(8 * Math.SQRT2, 1);
    expect(corner.lng).toBeGreaterThan(at(0, 0).lng);
    expect(corner.lat).toBeLessThan(at(0, 200).lat);
  });

  it('같은 점이 겹치거나 왔던 길을 되돌아가도 숫자가 깨지지 않는다', () => {
    for (const path of [
      [at(0, 0), at(0, 0), at(0, 100)],
      [at(0, 0), at(0, 100), at(0, 0)],
      [at(0, 0), at(0, 0)],
    ]) {
      for (const point of shiftPath(path, 8, ZOOM)) {
        expect(Number.isFinite(point.lat) && Number.isFinite(point.lng)).toBe(true);
      }
    }
  });
});

describe('laneOffsets', () => {
  const road = [at(0, 0), at(0, 400), at(30, 800)];
  const back = [...road].reverse();
  const lanes = (paths: RoutePoint[][], zoom = ZOOM) => laneOffsets(paths)(zoom);

  it('다른 길은 비키지 않는다 — 교차로에서 만나기만 해도', () => {
    expect(lanes([road, [at(-200, 200), at(200, 200)]])).toEqual([0, 0]);
    expect(lanes([road, [at(60, 0), at(60, 400)]])).toEqual([0, 0]);
  });

  it('돌아오는 길은 옆으로 비킨다', () => {
    expect(lanes([road, back])).toEqual([0, LANE_PX]);
  });

  it('큰길을 네 번 지나면 네 줄이 전부 다른 자리다', () => {
    const paths = [road, back, road, back];
    // 북으로 가는 길을 기준으로 뒤집으면 땅 위의 자리가 된다.
    const spots = lanes(paths).map((lane, i) => (paths[i] === road ? lane : -lane));
    expect(new Set(spots).size).toBe(4);
  });

  it('건너편 인도로 돌아오는 길은 바깥쪽으로 비키고, 크게 보면 비키지 않는다', () => {
    // 10m 동쪽의 인도로 내려온다. 남쪽으로 갈 때의 동쪽은 왼쪽이다.
    const paths = [
      [at(0, 0), at(0, 400)],
      [at(10, 400), at(10, 0)],
    ];
    expect(lanes(paths, 16)).toEqual([0, -LANE_PX]);
    expect(lanes(paths, 19)).toEqual([0, 0]);
  });

  it('한 구간이 왔던 길을 되돌아가면 오가는 두 줄로 갈린다', () => {
    expect(lanes([[at(0, 0), at(0, 300), at(0.1, 300), at(0.1, 0)]])).toEqual([LANE_PX]);
  });

  it('빈 선과 길이 0인 선에서도 답이 나온다', () => {
    expect(lanes([])).toEqual([]);
    expect(lanes([[], [at(0, 0), at(0, 0)], road])).toEqual([0, 0, 0]);
  });
});

describe('화살표와 시간 칩', () => {
  it('짧은 구간에는 화살표 하나, 긴 구간에는 드문드문', () => {
    expect(arrowSpacing(200)).toEqual({ offset: '75%', repeat: '0' });
    expect(arrowSpacing(60)).toEqual({ offset: '90%', repeat: '0' });
    // 920px에 넷 — 가운데(460px)는 비어 있다.
    expect(arrowSpacing(920)).toEqual({ offset: '115px', repeat: '230px' });
  });

  it('칩이 뒤쪽에 앉으면 하나뿐인 화살표는 앞쪽에 선다', () => {
    expect(arrowSpacing(200, 0.62).offset).toBe('25%');
  });

  it('갔다가 돌아오는 두 구간의 칩은 서로 덮지 않는다', () => {
    const road = [at(0, 0), at(0, 500)];
    const paths = [road, [...road].reverse()];
    const [first, second] = chipSpots(paths, ZOOM);
    expect(first).toBe(0.5);
    const between = pathLengthPx(
      [pointAlong(paths[0], first, ZOOM), pointAlong(paths[1], second, ZOOM)],
      ZOOM,
    );
    expect(between).toBeGreaterThan(26);
  });
});
