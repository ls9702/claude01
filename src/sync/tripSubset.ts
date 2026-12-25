/**
 * 여행 몇 개만 떼어 내기 (M60).
 *
 * 워크스페이스 하나에는 여러 여행이 들어 있다. 주소마다 일행이 다른 서버에서
 * 백업 파일을 통째로 합치면, 오사카 일행이 제주 여행의 메모까지 보게 된다.
 * `deploy/pi/import-data.py`의 `only_trips`와 같은 규칙이다.
 */

import type { Id, Workspace } from '../types/models';

function inTrips<T extends { tripId: Id }>(map: Record<Id, T>, ids: ReadonlySet<Id>): Record<Id, T> {
  return Object.fromEntries(Object.entries(map).filter(([, row]) => ids.has(row.tripId)));
}

/** 고른 여행에 딸린 것만 남긴 사본. 전부 골랐으면 받은 것을 그대로 돌려준다. */
export function onlyTrips(workspace: Workspace, ids: ReadonlySet<Id>): Workspace {
  const all = Object.keys(workspace.trips);
  if (all.every((id) => ids.has(id))) return workspace;

  const cards = inTrips(workspace.cards, ids);
  /** 읽은 기록의 열쇠: `song` / `memo:<여행>:<사람>` / `card:<카드>:<사람>`. */
  const belongs = (key: string): boolean => {
    const [kind, owner] = key.split(':');
    if (owner === undefined) return true;
    return kind === 'memo' ? ids.has(owner) : kind === 'card' && owner in cards;
  };

  return {
    schemaVersion: 1,
    trips: Object.fromEntries(Object.entries(workspace.trips).filter(([id]) => ids.has(id))),
    sheets: inTrips(workspace.sheets, ids),
    columns: inTrips(workspace.columns, ids),
    cards,
    days: inTrips(workspace.days, ids),
    entries: inTrips(workspace.entries, ids),
    // 지운 기록에는 id와 시각뿐이다. 버리면 지운 카드가 되살아날 수 있다.
    tombstones: workspace.tombstones,
    ...(workspace.memos ? { memos: inTrips(workspace.memos, ids) } : {}),
    ...(workspace.drawPages ? { drawPages: inTrips(workspace.drawPages, ids) } : {}),
    ...(workspace.seenBy
      ? { seenBy: Object.fromEntries(Object.entries(workspace.seenBy).filter(([key]) => belongs(key))) }
      : {}),
  };
}

/** 어느 여행을 가져올지 묻는 데 필요한 것. */
export interface TripChoice {
  id: Id;
  title: string;
  cards: number;
  /** 이미 여기 있는 여행인가. */
  here: boolean;
}

/**
 * 물어야 하면 고를 목록, 아니면 `null`.
 *
 * 여행이 하나뿐이거나 전부 이미 여기 있으면 묻지 않는다 — 합쳐도 이 자리의
 * 일행이 처음 보는 여행이 생기지 않는다.
 */
export function tripChoices(local: Workspace, imported: Workspace): TripChoice[] | null {
  const trips = Object.values(imported.trips);
  if (trips.length < 2 || trips.every((trip) => trip.id in local.trips)) return null;

  const counts = new Map<Id, number>();
  for (const card of Object.values(imported.cards)) {
    counts.set(card.tripId, (counts.get(card.tripId) ?? 0) + 1);
  }
  return trips
    .sort((a, b) => b.createdAt - a.createdAt)
    .map(({ id, title }) => ({ id, title, cards: counts.get(id) ?? 0, here: id in local.trips }));
}
