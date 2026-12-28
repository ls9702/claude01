/**
 * 보드에 담은 AI 카드의 위치를 뒤에서 채운다 (M67).
 *
 * 카드는 누르는 즉시 보드에 서고, 위치는 잠시 뒤 들어온다. 찾는 동안 시트를 닫아도
 * 계속 찾아야 하므로 컴포넌트가 아니라 여기에 산다. 저장하지는 않는다: 위치가
 * 들어갔는지는 카드가 알고 있다.
 *
 * 한 번에 한 장씩 찾는다. 「모두 추가」가 여덟 장을 한꺼번에 던지면 구글 키가 없는
 * 기기에서는 AI의 분당 횟수와 OpenStreetMap의 초당 한 번을 넘긴다.
 */

import { create } from 'zustand';
import { toGeoPoint } from '../ai/aiPlaces';
import type { AiSuggestion } from '../ai/prompts';
import { cardPoint } from '../map/airports';
import { findSpot, type Spot } from '../map/spot';
import type { Card, Id, Workspace } from '../types/models';
import { useWorkspaceStore } from './workspaceStore';

export type PlaceLookup = 'finding' | 'missed';

export const useCardPlaces = create<{ lookups: Record<Id, PlaceLookup> }>()(() => ({ lookups: {} }));

/** 한 장을 찾는 데 주는 시간. 넘기면 뒤에 선 카드들이 기다리다 지친다. */
const LOOKUP_TIMEOUT_MS = 60_000;

const mark = (cardId: Id, lookup: PlaceLookup | null): void =>
  useCardPlaces.setState(({ lookups }) => {
    const { [cardId]: _old, ...rest } = lookups;
    return { lookups: lookup ? { ...rest, [cardId]: lookup } : rest };
  });

/**
 * 이 제안이 카드에 넣어 줄 위치. 넣을 것이 없으면 `null`.
 *
 * 이미 위치가 있는 카드는 건드리지 않는다 — 사람이 고른 자리일 수 있다. 체크리스트
 * 칸의 할 일에는 자리가 없다.
 */
export function spotToAdd(
  workspace: Workspace,
  suggestion: AiSuggestion,
  columnId: Id | undefined,
  card?: Card,
): Spot | null {
  const { place, address } = suggestion;
  if (!place && !address) return null;
  if (columnId && workspace.columns[columnId]?.todo) return null;
  return cardPoint(workspace, card) ? null : { place, address };
}

let line: Promise<void> = Promise.resolve();

/** 카드의 위치를 찾아 넣는다. 그사이 사람이 위치를 정했으면 그대로 둔다. */
export function locateCard(cardId: Id, spot: Spot): void {
  if (useCardPlaces.getState().lookups[cardId] === 'finding') return;
  mark(cardId, 'finding');

  const waiting = (): Card | undefined => {
    const card = useWorkspaceStore.getState().workspace.cards[cardId];
    return card?.location ? undefined : card;
  };
  line = line.then(async () => {
    const card = waiting();
    if (!card) return mark(cardId, null);

    const { destination } = useWorkspaceStore.getState().workspace.trips[card.tripId] ?? {};
    let timer: ReturnType<typeof setTimeout> | undefined;
    const found = await Promise.race([
      findSpot(spot, destination),
      new Promise<null>((resolve) => {
        timer = setTimeout(() => resolve(null), LOOKUP_TIMEOUT_MS);
      }),
    ]);
    clearTimeout(timer);

    if (!waiting()) return mark(cardId, null);
    if (found) useWorkspaceStore.getState().updateCard(cardId, { location: toGeoPoint(found) });
    mark(cardId, found ? null : 'missed');
  });
}
