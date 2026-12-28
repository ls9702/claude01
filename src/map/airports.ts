/**
 * 항공편 카드가 서는 자리 (M66).
 *
 * 마법사가 만든 ✈️ 카드에는 위치가 없다. 그래서 첫날의 길이 공항이 아니라 시내의
 * 첫 장소에서 시작했고, 공항버스를 적어도 어디서 타는지 지도가 몰랐다. 공항 코드가
 * 시트에 적혀 있으니 자리는 이미 아는 것이다.
 *
 * **저장하지 않고 읽을 때 채운다.** 카드에 적어 넣으면 카드 전체가 LWW로 새 도장을
 * 받아, 상대가 방금 적은 항공권 지출을 이긴다. 사람이 위치를 적으면 그쪽이 먼저다.
 */

import type { Card, GeoPoint, Workspace } from '../types/models';
import { FLIGHT_CARD_PREFIX } from '../utils/flights';
import { AIRPORT_TABLE } from './airportTable';

let table: Map<string, { lat: number; lng: number }> | null = null;

/** `OIT` → 오이타 공항. 코드가 아니거나 모르는 코드면 `undefined`. */
export function airportPoint(code: string | undefined): GeoPoint | undefined {
  const key = code?.trim().toUpperCase() ?? '';
  if (!/^[A-Z]{3}$/.test(key)) return undefined;
  table ??= new Map(
    AIRPORT_TABLE.split(' ').map((row) => {
      const [lat, lng] = row.slice(3).split(',').map(Number);
      return [row.slice(0, 3), { lat, lng }];
    }),
  );
  const point = table.get(key);
  return point && { ...point, address: `${key} 공항` };
}

/**
 * 항공편 카드의 공항 — **여행지 쪽** 하나. 출발편은 내리는 곳, 귀국편은 타는 곳이다.
 * 인천까지 이으면 첫날 지도가 바다 건너까지 물러나 시내가 보이지 않는다.
 *
 * 제목은 사람이 고칠 수 있어 통째로 맞추지 않고 `ICN→OIT`만 본다.
 */
function flightAirport(workspace: Workspace, card: Card): GeoPoint | undefined {
  if (!card.title.startsWith(FLIGHT_CARD_PREFIX)) return undefined;
  for (const sheet of Object.values(workspace.sheets)) {
    if (sheet.tripId !== card.tripId) continue;
    for (const [leg, code] of [
      [sheet.outboundFlight, sheet.outboundFlight?.to],
      [sheet.inboundFlight, sheet.inboundFlight?.from],
    ] as const) {
      if (!leg?.from || !leg.to || !card.title.includes(`${leg.from}→${leg.to}`)) continue;
      return airportPoint(code);
    }
  }
  return undefined;
}

/** 카드가 지도에 서는 자리 — 적어 둔 위치, 없으면 항공편의 공항. */
export const cardPoint = (
  workspace: Workspace,
  card: Card | undefined,
): GeoPoint | undefined => card && (card.location ?? flightAirport(workspace, card));
