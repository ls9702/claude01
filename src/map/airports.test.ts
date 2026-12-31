import { describe, expect, it } from 'vitest';
import { emptyWorkspace, type FlightLeg, type GeoPoint, type Workspace } from '../types/models';
import { flightCardTitle } from '../utils/flights';
import { dayRouteWindowed } from '../timeline/route';
import { airportPoint, cardPoint } from './airports';
import { locatedCards } from './filter';
import { auditTargets } from './locationAudit';

const AT = 1_760_000_000_000;
const BEPPU: GeoPoint = { lat: 33.279, lng: 131.506 };
const HOTEL: GeoPoint = { lat: 33.281, lng: 131.507 };

const leg = (from: string, to: string, date: string): FlightLeg => ({
  date,
  depTime: '11:00',
  arrTime: '12:55',
  from,
  to,
  flightNo: '7C1811',
});

/** 신고된 일정 그대로: 항공편 → 공항버스(내리는 곳만 적음) → 호텔. */
function beppu(outbound = leg('ICN', 'OIT', '2027-03-05')): Workspace {
  const ws = emptyWorkspace();
  const base = { tripId: 't1', createdAt: AT, updatedAt: AT };
  const column = (id: string, name: string, icon: string, cardOrder: string[]) => {
    ws.columns[id] = { ...base, id, name, color: 'sky', icon, cardOrder };
  };
  const card = (id: string, columnId: string, title: string, location?: GeoPoint) => {
    ws.cards[id] = { ...base, id, columnId, title, location };
  };
  const inbound = leg('OIT', 'ICN', '2027-03-07');
  ws.trips.t1 = { id: 't1', title: '벳푸', currency: 'KRW', columnOrder: ['move', 'stay'], sheetOrder: ['s1'], createdAt: AT, updatedAt: AT };
  column('move', '이동수단', '🚗', ['out', 'in', 'bus']);
  column('stay', '숙소', '🏨', ['hotel']);
  card('out', 'move', flightCardTitle(outbound, 'outbound'));
  card('in', 'move', flightCardTitle(inbound, 'inbound'));
  card('bus', 'move', '공항버스 에어라이너 (오이타 공항→벳푸 기타하마)', BEPPU);
  card('hotel', 'stay', '해자 호텔 하지메', HOTEL);
  ws.sheets.s1 = { ...base, id: 's1', name: '일정', dayOrder: ['d1', 'd2'], outboundFlight: outbound, inboundFlight: inbound };
  ws.days.d1 = { ...base, id: 'd1', sheetId: 's1', date: '2027-03-05' };
  ws.days.d2 = { ...base, id: 'd2', sheetId: 's1', date: '2027-03-07' };
  for (const [cardId, dayId, startMin] of [
    ['out', 'd1', 660],
    ['bus', 'd1', 810],
    ['hotel', 'd1', 870],
    ['in', 'd2', 840],
  ] as const) {
    ws.entries[cardId] = { ...base, id: cardId, cardId, dayId, startMin, durationMin: 50 };
  }
  return ws;
}

describe('airportPoint', () => {
  it('코드는 대소문자와 빈칸을 가리지 않고, 모르는 것은 지어내지 않는다', () => {
    expect(airportPoint(' oit ')).toMatchObject({ lat: 33.479, lng: 131.737, address: 'OIT 공항' });
    expect(airportPoint('ZZZ')).toBeUndefined();
    expect(airportPoint('오이타')).toBeUndefined();
    expect(airportPoint(undefined)).toBeUndefined();
  });
});

describe('cardPoint', () => {
  it('출발편은 내리는 공항, 귀국편은 타는 공항에 선다', () => {
    const ws = beppu();
    expect(cardPoint(ws, ws.cards.out)?.address).toBe('OIT 공항');
    expect(cardPoint(ws, ws.cards.in)?.address).toBe('OIT 공항');
  });

  it('사람이 적은 위치가 먼저고, 제목 뒤를 고쳐도 공항을 안다', () => {
    const ws = beppu();
    ws.cards.out = { ...ws.cards.out, title: '✈️ ICN→OIT 제주항공' };
    expect(cardPoint(ws, ws.cards.out)?.address).toBe('OIT 공항');
    ws.cards.out = { ...ws.cards.out, location: BEPPU };
    expect(cardPoint(ws, ws.cards.out)).toBe(BEPPU);
  });

  it('항공편이 아니거나 코드를 모르면 자리가 없다', () => {
    const ws = beppu(leg('인천', '오이타', '2027-03-05'));
    expect(cardPoint(ws, ws.cards.out)).toBeUndefined();
    ws.cards.bus = { ...ws.cards.bus, title: 'ICN→OIT', location: undefined };
    expect(cardPoint(ws, ws.cards.bus)).toBeUndefined();
    expect(cardPoint(ws, undefined)).toBeUndefined();
  });
});

describe('공항에서 시내까지의 길', () => {
  it('첫날의 길이 공항에서 시작하고 버스 다리는 찻길이다', () => {
    const { stops, legs } = dayRouteWindowed(beppu(), 'd1', ['d1', 'd2']);
    expect(stops.map((stop) => stop.cardId)).toEqual(['out', 'bus', 'hotel']);
    expect(legs).toHaveLength(2);
    expect(stops.map((stop) => stop.byRoad)).toEqual([undefined, 'bus', undefined]);
  });

  it('위치를 적지 않은 버스 카드도 그 다리를 찻길로 만든다', () => {
    const ws = beppu();
    ws.cards.bus = { ...ws.cards.bus, location: undefined };
    const { stops, legs } = dayRouteWindowed(ws, 'd1', ['d1', 'd2']);
    expect(legs[0].transportCardId).toBe('bus');
    expect(stops[1]).toMatchObject({ cardId: 'hotel', byRoad: 'bus' });
  });

  it('열차에는 찻길을 묻지 않는다 — 「Busan」은 버스가 아니다', () => {
    const ws = beppu();
    ws.cards.bus = { ...ws.cards.bus, title: 'Busan행 열차' };
    expect(dayRouteWindowed(ws, 'd1', ['d1', 'd2']).stops[1].byRoad).toBeUndefined();
  });

  it('핀에는 서지만 위치 점검은 묻지 않고, 저장된 카드는 그대로다', () => {
    const ws = beppu();
    expect(locatedCards(ws, 't1').map((card) => card.id)).toEqual(['out', 'in', 'bus', 'hotel']);
    expect(auditTargets(ws, 't1').map((target) => target.cardId)).toEqual(['bus', 'hotel']);
    expect(ws.cards.out.location).toBeUndefined();
  });
});
