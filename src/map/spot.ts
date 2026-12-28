/**
 * AI가 말한 장소 하나를 지도 위의 한 점으로 (M67).
 *
 * AI 대화와 추천이 내민 카드에는 좌표가 없다. 모델은 가게의 이름과 주소는 잘 알지만
 * 좌표는 블록 단위로 흘리기 때문이다(M35·M44). 그래서 모델에게는 **현지 이름과
 * 주소**만 적게 하고, 좌표는 여기서 지도에게 묻는다.
 *
 * 기본은 구글이다. 이 앱의 지도가 구글이라(M63) 구글이 아는 자리가 화면에 보이는 그
 * 자리다. 구글 키가 없거나, 부르지 못했거나, 구글이 모르는 곳일 때만 카드 편집의
 * 검색과 같은 다음 계단(AI → OpenStreetMap)으로 내려간다.
 *
 * 검색창과 다른 점은 **고르는 사람이 없다**는 것이다. 그래서 지도가 확인해 준 자리만
 * 받고, 주소 없이 이름만으로 찾은 곳이 여행지에서 너무 멀면 버린다. 틀린 핀보다는
 * 「못 찾았다」가 낫다.
 */

import type { PlaceCandidate } from '../ai/aiPlaces';
import type { GeoPoint } from '../types/models';
import { googlePlaceSearch, hasGoogleLookup } from './googlePlaceLookup';
import { searchPlacesRefined, type SmartSearchOptions, type SmartSearchResult } from './placeSearch';
import { haversineKm } from './refine';

/** AI가 카드에 적어 준 장소. 둘 중 하나는 있다. */
export interface Spot {
  /** 현지 표기 이름(지점까지). */
  place?: string;
  /** 현지 표기 주소. */
  address?: string;
}

/**
 * 이름만으로 찾은 곳이 여행지에서 이보다 멀면 다른 곳으로 본다(km).
 *
 * 벳푸에서 후쿠오카(120km), 오사카에서 히로시마(280km)는 한 여행이다. 이보다 먼
 * 답은 대개 이름만 같은 다른 지방의 가게다. 주소가 있으면 재지 않는다.
 */
export const SPOT_MAX_KM = 300;

export interface SpotDeps {
  hasGoogle: () => boolean;
  googleSearch: (query: string, bias?: GeoPoint) => Promise<PlaceCandidate[]>;
  /** 구글 다음 계단들 — 검색창과 같은 AI → OSM. */
  search: (query: string, options: SmartSearchOptions) => Promise<SmartSearchResult>;
}

const DEFAULT_DEPS: SpotDeps = {
  hasGoogle: hasGoogleLookup,
  googleSearch: googlePlaceSearch,
  search: searchPlacesRefined,
};

/** 찾지 못했으면 `null`. 실패도 `null`이다 — 부르는 쪽이 할 말은 하나뿐이다. */
export async function findSpot(
  spot: Spot,
  destination?: GeoPoint,
  deps: SpotDeps = DEFAULT_DEPS,
): Promise<PlaceCandidate | null> {
  const place = spot.place?.trim() ?? '';
  const address = spot.address?.trim() ?? '';
  const name = place || address;
  if (name === '') return null;

  const nearby = (found: PlaceCandidate): boolean =>
    !destination || haversineKm(destination, found) <= SPOT_MAX_KM;

  if (deps.hasGoogle()) {
    try {
      // 이름과 주소를 함께 주면 같은 이름의 다른 지점을 고르지 않는다.
      if (place && address) {
        const [both] = await deps.googleSearch(`${place}, ${address}`, destination);
        if (both) return both;
      }
      const hits = await deps.googleSearch(name, destination);
      const hit = place ? hits.find(nearby) : hits[0];
      if (hit) return hit;
    } catch {
      // 키가 거절됐거나 스크립트가 막혔다 — 다음 계단이 있다.
    }
  }

  try {
    const { source, results } = await deps.search(name, {
      destination: address || destination?.address,
      bias: destination,
      deps: { hasGoogle: () => false },
    });
    // 모델의 기억뿐인 좌표는 쓰지 않는다.
    const known = source === 'ai' ? results.filter((row) => row.refined) : results;
    return (address ? known[0] : known.find(nearby)) ?? null;
  } catch {
    return null;
  }
}
