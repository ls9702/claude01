/**
 * 구글 `fitBounds`에 「여기까지만 확대」를 말하는 법.
 *
 * Leaflet의 `fitBounds`는 `maxZoom`을 받지만 구글의 것은 받지 않는다. 핀이
 * 하나뿐이거나 호텔 체크인·체크아웃처럼 같은 자리에 둘이 서면, 구글은 건물
 * 현관까지 파고든다. 부른 **뒤에** 배율을 낮추는 방법은 `fitBounds`가 애니메이션
 * 중이면 덮어써진다 — 그래서 맞출 범위 자체를 그 배율만큼 넓혀서 건넨다.
 */

interface Point {
  lat: number;
  lng: number;
}

/** 배율 0에서 세계 한 바퀴의 폭(px). */
const WORLD_PX = 256;

/**
 * 범위에 더할 두 점 — 이미 충분히 넓으면 빈 배열.
 *
 * 가로만 넓히면 된다: `fitBounds`는 가로와 세로 중 **덜** 확대되는 쪽을 따른다.
 */
export function fitCapPoints(
  points: readonly Point[],
  widthPx: number,
  paddingPx: number,
  maxZoom: number,
): Point[] {
  if (points.length === 0) return [];
  const lats = points.map((point) => point.lat);
  const lngs = points.map((point) => point.lng);
  const west = Math.min(...lngs);
  const east = Math.max(...lngs);

  const usable = Math.max(widthPx - paddingPx * 2, 1);
  // 1% 좁게 — 딱 맞추면 반올림 오차가 한 단계 아래 배율을 고른다.
  const span = (usable / (WORLD_PX * 2 ** maxZoom)) * 360 * 0.99;
  if (east - west >= span) return [];

  const lat = (Math.min(...lats) + Math.max(...lats)) / 2;
  const lng = (west + east) / 2;
  return [
    { lat, lng: lng - span / 2 },
    { lat, lng: lng + span / 2 },
  ];
}
