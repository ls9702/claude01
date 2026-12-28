import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { PlaceCandidate } from '../ai/aiPlaces';
import { emptyWorkspace, type Id } from '../types/models';
import { locateCard, spotToAdd, useCardPlaces } from './cardPlaces';
import { useWorkspaceStore } from './workspaceStore';

vi.mock('./persistMiddleware', () => ({
  idbStorage: { getItem: async () => null, setItem: async () => {}, removeItem: async () => {} },
}));

/** 지도의 답을 시험이 쥐고 있다가 준다. */
let answers: ((found: PlaceCandidate | null) => void)[] = [];
vi.mock('../map/spot', () => ({
  findSpot: () =>
    new Promise((resolve) => {
      answers.push(resolve);
    }),
}));

const SHU: PlaceCandidate = { name: '카페 슈', locality: '벳푸시', lat: 33.27, lng: 131.5 };
const SPOT = { place: 'cafe SHU' };

const store = () => useWorkspaceStore.getState();
const card = (id: Id) => store().workspace.cards[id];
const lookup = (id: Id) => useCardPlaces.getState().lookups[id];
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

function addCard(title: string): Id {
  const [trip] = Object.values(store().workspace.trips);
  return store().addCard(trip.id, trip.columnOrder[2], { title })!;
}

beforeEach(() => {
  answers = [];
  useWorkspaceStore.setState({ workspace: emptyWorkspace(), dirty: false });
  useCardPlaces.setState({ lookups: {} });
  store().addTrip('벳푸');
});

describe('locateCard', () => {
  it('찾은 자리를 이름과 주소까지 카드에 넣는다', async () => {
    const id = addCard('카페 슈');
    locateCard(id, SPOT);
    expect(lookup(id)).toBe('finding');
    await settle();
    answers[0](SHU);
    await settle();
    expect(card(id).location).toEqual({ lat: 33.27, lng: 131.5, address: '카페 슈, 벳푸시' });
    expect(lookup(id)).toBeUndefined();
  });

  it('한 번에 한 장씩 찾고, 못 찾은 카드가 다음 카드를 막지 않는다', async () => {
    const [first, second] = [addCard('하나'), addCard('둘')];
    locateCard(first, SPOT);
    locateCard(second, SPOT);
    await settle();
    expect(answers).toHaveLength(1);
    answers[0](null);
    await settle();
    expect(lookup(first)).toBe('missed');
    answers[1](SHU);
    await settle();
    expect(card(second).location).toBeDefined();
  });

  it('찾는 사이 사람이 고른 위치를 덮지 않고, 지운 카드를 되살리지 않는다', async () => {
    const [mine, gone] = [addCard('하나'), addCard('둘')];
    const picked = { lat: 1, lng: 2, address: '내가 고른 곳' };
    locateCard(mine, SPOT);
    await settle();
    store().updateCard(mine, { location: picked });
    answers[0](SHU);
    await settle();
    expect(card(mine).location).toEqual(picked);

    locateCard(gone, SPOT);
    await settle();
    store().deleteCard(gone);
    answers[1](SHU);
    await settle();
    expect(card(gone)).toBeUndefined();
    expect(useCardPlaces.getState().lookups).toEqual({});
  });
});

describe('spotToAdd', () => {
  const suggestion = { title: '카페 슈', columnName: '식사', place: 'cafe SHU' };

  it('이름이나 주소가 있을 때만, 위치가 빈 카드에만, 체크리스트가 아닌 칸에만', () => {
    const id = addCard('카페 슈');
    const { workspace } = store();
    const { columnId } = card(id);
    expect(spotToAdd(workspace, suggestion, columnId, card(id))).toMatchObject(SPOT);
    expect(spotToAdd(workspace, { title: '산책', columnName: '볼거리' }, columnId)).toBeNull();
    const placed = { ...card(id), location: { lat: 1, lng: 2 } };
    expect(spotToAdd(workspace, suggestion, columnId, placed)).toBeNull();
    const todo = Object.values(workspace.columns).find((column) => column.todo)!;
    expect(spotToAdd(workspace, suggestion, todo.id)).toBeNull();
  });
});
