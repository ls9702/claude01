/**
 * 구글 지도 위 동선의 겉모양 (M68) — 색, 화살표, 비켜 서기. 전부 순수 함수다.
 *
 * M42의 하루는 짙은 선 하나였고 화살표가 80px마다 섰다. 좁은 동네를 걸어 다닌 날은
 * 오가는 길이 한 줄로 겹쳐, 화살표만 빽빽하고 어느 쪽으로 가는지 읽을 수 없었다.
 *
 * - **구간마다 색이 바뀐다.** 색에는 뜻이 없다. 앞뒤 구간과 다르면 된다.
 * - **걷기는 동그란 점선, 타는 것은 굵은 실선**, 길을 모르는 구간은 회색 점선이다.
 * - **같은 길을 지나는 구간은 옆으로 비켜 선다.** 비키는 폭은 화면의 픽셀이라, 확대할
 *   때마다 다시 잰다.
 */

import type { RouteLegResult, RoutePoint } from './googleRoutes';

/**
 * 구간 색. 이웃끼리는(마지막과 처음도) 색각 이상에서도 갈리는 순서다. 카테고리 색보다
 * 진해서 구글 지도의 길과 바다 위에서도 읽힌다.
 */
export const LEG_HEX: readonly string[] = [
  '#1667d9',
  '#e25b00',
  '#a3269b',
  '#8a5a00',
  '#6a35c9',
  '#0a8f3c',
];

export const legHex = (index: number): string => LEG_HEX[index % LEG_HEX.length];

/** 구글이 길을 모르는 구간 — 두 곳을 곧게 이은 짐작이라 색을 주지 않는다. */
export const UNKNOWN_LEG_HEX = '#6b7280';

/** `order`는 여러 날을 한 화면에 볼 때의 순서선 — 날마다 한 색이다. */
export type LegLook = 'walk' | 'ride' | 'unknown' | 'order';

export const legLook = (result: RouteLegResult | undefined): LegLook =>
  !result ? 'unknown' : result.mode === 'WALK' ? 'walk' : 'ride';

/* ------------------------------------------------------------------ *
 * 화면의 픽셀
 * ------------------------------------------------------------------ */

interface Px {
  x: number;
  y: number;
}

const RAD = Math.PI / 180;

/** 이 배율에서 지구 한 바퀴의 픽셀 — 웹 메르카토르. */
const worldPx = (zoom: number): number => 256 * 2 ** zoom;

function toPx(point: RoutePoint, zoom: number): Px {
  const size = worldPx(zoom);
  const sin = Math.sin(point.lat * RAD);
  return {
    x: ((point.lng + 180) / 360) * size,
    y: (0.5 - Math.log((1 + sin) / (1 - sin)) / (4 * Math.PI)) * size,
  };
}

function fromPx({ x, y }: Px, zoom: number): RoutePoint {
  const size = worldPx(zoom);
  return {
    lat: Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / size))) / RAD,
    lng: (x / size) * 360 - 180,
  };
}

/** 이 배율에서 선의 길이, px. */
export function pathLengthPx(path: readonly RoutePoint[], zoom: number): number {
  const points = path.map((point) => toPx(point, zoom));
  return points
    .slice(1)
    .reduce((sum, point, i) => sum + Math.hypot(point.x - points[i].x, point.y - points[i].y), 0);
}

/** 선 위의 한 자리 — `fraction`은 길이의 비율. */
export function pointAlong(
  path: readonly RoutePoint[],
  fraction: number,
  zoom: number,
): RoutePoint {
  const points = path.map((point) => toPx(point, zoom));
  let left = pathLengthPx(path, zoom) * fraction;
  for (let i = 0; i + 1 < points.length; i += 1) {
    const a = points[i];
    const b = points[i + 1];
    const span = Math.hypot(b.x - a.x, b.y - a.y);
    if (span > 0 && left <= span) {
      const t = left / span;
      return fromPx({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t }, zoom);
    }
    left -= span;
  }
  return path[path.length - 1];
}

/**
 * 선을 **가는 방향의 오른쪽**으로 `offset`px 비켜 놓는다. 음수면 왼쪽.
 *
 * 꺾인 자리에서는 두 변의 가운데로 민다. 날카로운 모서리에서 끝없이 튀어나가지 않게
 * 늘어나는 폭에는 한도가 있다.
 */
export function shiftPath(
  path: readonly RoutePoint[],
  offset: number,
  zoom: number,
): RoutePoint[] {
  if (offset === 0) return path.slice();
  const points: Px[] = [];
  for (const point of path) {
    const next = toPx(point, zoom);
    const last = points[points.length - 1];
    if (!last || Math.hypot(next.x - last.x, next.y - last.y) > 0.01) points.push(next);
  }
  if (points.length < 2) return path.slice();

  // 화면의 y는 아래로 자란다 — 그래서 (-dy, dx)가 오른쪽이다.
  const sides = points.slice(1).map((b, i) => {
    const a = points[i];
    const span = Math.hypot(b.x - a.x, b.y - a.y);
    return { x: -(b.y - a.y) / span, y: (b.x - a.x) / span };
  });
  return points.map((point, i) => {
    const before = sides[Math.max(0, i - 1)];
    const after = sides[Math.min(sides.length - 1, i)];
    const span = Math.hypot(before.x + after.x, before.y + after.y);
    // 왔던 길을 그대로 되돌아가는 꼭짓점 — 가운데가 없다.
    if (span < 0.01) return fromPx({ x: point.x + after.x * offset, y: point.y + after.y * offset }, zoom);
    const x = (before.x + after.x) / span;
    const y = (before.y + after.y) / span;
    const reach = offset / Math.max(0.55, x * after.x + y * after.y);
    return fromPx({ x: point.x + x * reach, y: point.y + y * reach }, zoom);
  });
}

/* ------------------------------------------------------------------ *
 * 비켜 서기
 * ------------------------------------------------------------------ */

/** 나란히 선 두 선의 사이, px — 흰 테두리까지 10px인 선 둘이 서로를 덮지 않는다. */
export const LANE_PX = 11;

/** 이만큼만 떨어져도 두 선은 갈려 보인다, px — 한 칸 더 밀려나 제 길을 벗어나는 것보다 낫다. */
const CLEAR_PX = 8;

/** 가까운 자리부터. 오른쪽이 먼저라, 오가는 두 구간은 저절로 양쪽으로 갈린다. */
const LANES = [0, 1, -1, 2, -2, 3, -3].map((lane) => lane * LANE_PX);

/** 이만큼 가까이 나란하면 같은 길이다, m. 큰길의 양쪽 인도와 차선까지 든다. */
const SAME_ROAD_M = 14;
/** 선을 이 간격으로 짚어 가며 견준다, m. */
const STEP_M = 12;
/** 짚은 자리가 이만큼 겹쳐야 같은 길 — 교차로에서 스치는 것은 세지 않는다. */
const MIN_SHARED = 3;
/** 한 구간에서 짚는 자리의 상한. 시내 구간에는 닿지 않는다. */
const MAX_SAMPLES = 12_000;
/** 두 방향이 30° 안이면 나란하다. */
const PARALLEL = Math.cos(30 * RAD);

interface Sample extends Px {
  dx: number;
  dy: number;
  leg: number;
}

/** 미터 평면 위에서 일정한 간격으로 짚은 자리들. */
function samplesOf(path: readonly RoutePoint[], leg: number, squeeze: number): Sample[] {
  const points = path.map((point) => ({ x: point.lng * 111_320 * squeeze, y: point.lat * 110_574 }));
  const spans = points.slice(1).map((b, i) => Math.hypot(b.x - points[i].x, b.y - points[i].y));
  const step = Math.max(STEP_M, spans.reduce((sum, span) => sum + span, 0) / MAX_SAMPLES);
  const out: Sample[] = [];
  let at = 0;
  spans.forEach((span, i) => {
    const dx = (points[i + 1].x - points[i].x) / span;
    const dy = (points[i + 1].y - points[i].y) / span;
    for (; at <= span && span > 0; at += step) {
      out.push({ x: points[i].x + dx * at, y: points[i].y + dy * at, dx, dy, leg });
    }
    at -= span;
  });
  return out;
}

/** 같은 길을 지나는 다른 구간. `leg`가 자기 자신이면 왔던 길을 되돌아가는 구간이다. */
interface Rival {
  leg: number;
  /** 같은 방향이면 1, 마주 오면 -1. */
  way: number;
  /** 내 오른쪽으로 떨어진 거리의 평균, m — 큰길 양쪽의 인도는 처음부터 떨어져 있다. */
  side: number;
}

/**
 * 배율을 받아 구간마다 옆으로 비킬 폭(px, 가는 방향의 오른쪽이 +)을 내주는 함수를 만든다.
 *
 * 앞 구간부터 자리를 잡고, 뒤 구간은 자기와 길이 겹치는 앞 구간들을 피해 가장 가까운
 * 빈자리에 선다. 갔다가 돌아오는 길은 방향이 반대이므로 상대의 폭을 뒤집어 견준다.
 * 원래 떨어져 있는 길은 그 거리도 센다 — 비키려다 옆길에 올라타지 않도록. 그래서 확대할수록
 * 덜 비키고, 겹치는 자리를 찾는 비싼 일은 한 번만 한다.
 */
export function laneOffsets(
  paths: readonly (readonly RoutePoint[])[],
): (zoom: number) => number[] {
  const first = paths.find((path) => path.length > 0)?.[0];
  const squeeze = Math.cos((first?.lat ?? 0) * RAD);

  const grid = new Map<string, Sample[]>();
  const cell = (value: number): number => Math.floor(value / SAME_ROAD_M);

  const rivals = paths.map((path, leg): Rival[] => {
    const samples = samplesOf(path, leg, squeeze);
    for (const sample of samples) {
      const key = `${cell(sample.x)},${cell(sample.y)}`;
      const bucket = grid.get(key);
      if (bucket) bucket.push(sample);
      else grid.set(key, [sample]);
    }

    /** `구간|방향` → 겹친 자리마다 상대가 오른쪽으로 떨어진 거리. */
    const shared = new Map<string, number[]>();
    for (const sample of samples) {
      const nearest = new Map<string, { gap: number; side: number }>();
      for (let cx = -1; cx <= 1; cx += 1) {
        for (let cy = -1; cy <= 1; cy += 1) {
          for (const other of grid.get(`${cell(sample.x) + cx},${cell(sample.y) + cy}`) ?? []) {
            const along = sample.dx * other.dx + sample.dy * other.dy;
            if (Math.abs(along) < PARALLEL || (other.leg === leg && along > 0)) continue;
            const x = other.x - sample.x;
            const y = other.y - sample.y;
            const gap = Math.hypot(x, y);
            const key = `${other.leg}|${along > 0 ? 1 : -1}`;
            if (gap > SAME_ROAD_M || gap >= (nearest.get(key)?.gap ?? Infinity)) continue;
            nearest.set(key, { gap, side: x * sample.dy - y * sample.dx });
          }
        }
      }
      for (const [key, { side }] of nearest) {
        const sides = shared.get(key);
        if (sides) sides.push(side);
        else shared.set(key, [side]);
      };
    }

    return [...shared]
      .filter(([, sides]) => sides.length >= MIN_SHARED)
      .map(([key, sides]) => {
        const [other, way] = key.split('|').map(Number);
        return { leg: other, way, side: sides.reduce((sum, side) => sum + side, 0) / sides.length };
      });
  });

  return (zoom) => {
    const pxPerMeter = worldPx(zoom) / (360 * 111_320 * squeeze);
    const offsets: number[] = [];
    rivals.forEach((others, leg) => {
      offsets.push(
        LANES.find((lane) =>
          others.every(({ leg: other, way, side }) => {
            const there = side * pxPerMeter + way * (other === leg ? lane : offsets[other]);
            return Math.abs(lane - there) >= CLEAR_PX;
          }),
        ) ?? 0,
      );
    });
    return offsets;
  };
}

/* ------------------------------------------------------------------ *
 * 화살표와 시간 칩의 자리
 * ------------------------------------------------------------------ */

/** 화살표 사이, px. 한 화면에 방향이 읽힐 만큼만. */
const ARROW_GAP_PX = 230;

/** 이보다 짧은 구간에서는 가운데의 시간 칩이 선의 반을 가린다, px. */
const SHORT_LEG_PX = 140;

/**
 * 화살표를 세울 자리 — 구글의 `offset`과 `repeat`.
 *
 * 짧은 구간에는 하나, 긴 구간에는 **짝수**로 고르게 둔다. 가운데에는 시간 칩이 있다.
 */
export function arrowSpacing(lengthPx: number, chipAt = 0.5): { offset: string; repeat: string } {
  if (lengthPx < ARROW_GAP_PX * 1.5) {
    const ahead = lengthPx < SHORT_LEG_PX ? 90 : 75;
    return { offset: `${chipAt > 0.5 ? 100 - ahead : ahead}%`, repeat: '0' };
  }
  const gap = lengthPx / (2 * Math.max(1, Math.round(lengthPx / ARROW_GAP_PX / 2)));
  return { offset: `${Math.round(gap / 2)}px`, repeat: `${Math.round(gap)}px` };
}

/** 시간 칩 하나가 차지하는 상자, px. */
const CHIP_BOX = { width: 74, height: 26 };

/** 칩이 앉아 볼 자리들, 가운데부터. */
const CHIP_SPOTS = [0.5, 0.38, 0.62, 0.26, 0.74];

/**
 * 시간 칩이 앉을 자리(길이의 비율). 갔다가 돌아오는 두 구간은 가운데가 같은 자리라,
 * 그대로 두면 뒤의 칩이 앞의 칩을 덮는다.
 */
export function chipSpots(paths: readonly (readonly RoutePoint[])[], zoom: number): number[] {
  const taken: Px[] = [];
  return paths.map((path) => {
    const at = (spot: number): Px => toPx(pointAlong(path, spot, zoom), zoom);
    const spot =
      CHIP_SPOTS.find((candidate) => {
        const { x, y } = at(candidate);
        return taken.every(
          (chip) => Math.abs(chip.x - x) >= CHIP_BOX.width || Math.abs(chip.y - y) >= CHIP_BOX.height,
        );
      }) ?? CHIP_SPOTS[0];
    taken.push(at(spot));
    return spot;
  });
}
