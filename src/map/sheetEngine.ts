/**
 * 이 일정표의 지도를 무엇으로 그리는가 — 판정은 여기 한 곳뿐이다.
 *
 * 「값이 없다」를 무엇으로 읽을지가 파일마다 갈리면, 지도 탭은 구글인데 복제
 * 대화상자는 OSM이라고 말하는 화면이 생긴다.
 */

import type { MapEngine, Sheet } from '../types/models';

type EngineCarrier = Pick<Sheet, 'mapEngine'>;

/** 기본은 구글 — 사람이 고른 `'osm'`만 OSM이다. 일정표가 없어도 구글. */
export function sheetEngine(sheet: EngineCarrier | undefined): MapEngine {
  return sheet?.mapEngine === 'osm' ? 'osm' : 'google';
}

/**
 * 기본값이 아니라 **사람이 적은** 구글인가.
 *
 * 키 없는 기기의 안내 한 줄만 이 값을 읽는다: 고른 지도가 안 나오면 말해 줘야
 * 하지만, 기본값까지 말하면 키 없는 기기의 모든 지도에 같은 줄이 붙는다.
 */
export function choseGoogle(sheet: EngineCarrier | undefined): boolean {
  return sheet?.mapEngine === 'google';
}

/** 고른 지도를 시트에 적는 모양 — 구글은 기본이라 적지 않는다. */
export function engineToStore(choice: MapEngine): MapEngine | undefined {
  return choice === 'osm' ? 'osm' : undefined;
}
