import { describe, expect, it } from 'vitest';
import type { FundEntry, Trip } from '../types/models';
import {
  addMonths,
  cleanFund,
  isPlanned,
  liveFunds,
  monthBefore,
  monthlyCount,
  type FundInput,
} from './funds';

const entry = (id: string, over: Partial<FundEntry> = {}): FundEntry => ({
  id,
  kind: 'save',
  amount: 1_000,
  createdAt: new Date(2026, 2, 10, 12).getTime(),
  updatedAt: 1,
  ...over,
});

describe('monthlyCount', () => {
  const from = '2026-03';

  it('납입일 전날까지는 지난달까지, 당일부터 이번 달을 센다', () => {
    expect(monthlyCount({ from, day: 25 }, '2026-08-24')).toBe(5);
    expect(monthlyCount({ from, day: 25 }, '2026-08-25')).toBe(6);
    expect(monthlyCount({ from, day: 1 }, '2026-03-01')).toBe(1);
  });

  it('31일로 적으면 짧은 달은 말일이다', () => {
    expect(monthlyCount({ from: '2027-01', day: 31 }, '2027-02-27')).toBe(1);
    expect(monthlyCount({ from: '2027-01', day: 31 }, '2027-02-28')).toBe(2);
    // 윤년의 말일은 29일이다.
    expect(monthlyCount({ from: '2028-01', day: 30 }, '2028-02-28')).toBe(1);
    expect(monthlyCount({ from: '2028-01', day: 30 }, '2028-02-29')).toBe(2);
    expect(monthlyCount({ from, day: 31 }, '2026-04-30')).toBe(2);
  });

  it('끝 달까지 세고 멈춘다', () => {
    const monthly = { from, day: 25, until: '2026-05' };
    expect(monthlyCount(monthly, '2026-05-24')).toBe(2);
    expect(monthlyCount(monthly, '2026-05-25')).toBe(3);
    expect(monthlyCount(monthly, '2027-01-01')).toBe(3);
  });

  it('시작이 미래면 0이다', () => {
    expect(monthlyCount({ from, day: 1 }, '2026-02-28')).toBe(0);
    expect(monthlyCount({ from, day: 10 }, '2026-03-09')).toBe(0);
    expect(monthlyCount({ from: '2028-01', day: 1 }, '2026-03-09')).toBe(0);
  });

  it('해를 넘겨 센다', () => {
    expect(monthlyCount({ from: '2025-11', day: 5 }, '2026-02-05')).toBe(4);
  });
});

it('달 셈은 해를 넘는다', () => {
  expect(monthBefore('2026-08')).toBe('2026-07');
  expect(monthBefore('2026-01')).toBe('2025-12');
  expect(addMonths('2026-11', 3)).toBe('2027-02');
  expect(addMonths('2026-02', -24)).toBe('2024-02');
});

describe('isPlanned', () => {
  it('오늘보다 뒤만 예정이다', () => {
    expect(isPlanned(entry('a', { date: '2026-03-10' }), '2026-03-10')).toBe(false);
    expect(isPlanned(entry('a', { date: '2026-03-11' }), '2026-03-10')).toBe(true);
    expect(isPlanned(entry('a'), '2026-03-10')).toBe(false);
  });

  it('매월은 첫 납입일이 지나면 예정이 아니다 — 끝난 뒤에도', () => {
    const monthly = { from: '2026-03', day: 10, until: '2026-04' };
    expect(isPlanned(entry('a', { monthly }), '2026-03-09')).toBe(true);
    expect(isPlanned(entry('a', { monthly }), '2026-03-10')).toBe(false);
    expect(isPlanned(entry('a', { monthly }), '2027-01-01')).toBe(false);
  });
});

describe('liveFunds', () => {
  it('지운 것을 빼고 날짜 순으로 세운다', () => {
    const funds = Object.fromEntries(
      [
        entry('future', { date: '2026-08-01' }),
        entry('gone', { date: '2026-01-01', deletedAt: 5 }),
        entry('undated'),
        entry('monthly', { monthly: { from: '2026-03', day: 5 } }),
        entry('old', { date: '2026-02-01' }),
        // 같은 날이면 먼저 적은 것부터.
        entry('a', { date: '2026-04-01' }),
        entry('b', { date: '2026-04-01', createdAt: 1 }),
      ].map((item) => [item.id, item]),
    );
    expect(liveFunds({ funds } as unknown as Trip).map((item) => item.id)).toEqual([
      'old',
      'monthly',
      'undated',
      'b',
      'a',
      'future',
    ]);
    expect(liveFunds({} as Trip)).toEqual([]);
  });
});

describe('cleanFund', () => {
  const swap: FundInput = { kind: 'exchange', received: 100_000, receivedCurrency: 'JPY' };

  it('빈 칸과 그 종류에 없는 칸은 키째로 없앤다', () => {
    expect(
      cleanFund({
        kind: 'save',
        amount: 5,
        label: '  ',
        date: '',
        by: undefined,
        received: 3,
        receivedCurrency: 'JPY',
        separate: true,
      }),
    ).toStrictEqual({ kind: 'save', amount: 5 });
    expect(
      cleanFund({
        kind: 'spend',
        amount: 5,
        label: ' 보험 ',
        by: 'song',
        monthly: { from: '2026-03', day: 1 },
      }),
    ).toStrictEqual({ kind: 'spend', amount: 5, label: '보험', by: 'song' });
  });

  it('매월 항목에는 날짜가 없고, 빈 끝 달도 남지 않는다', () => {
    expect(
      cleanFund({
        kind: 'save',
        amount: 5,
        date: '2026-03-01',
        monthly: { from: '2026-03', day: 31, until: '' },
      }),
    ).toStrictEqual({ kind: 'save', amount: 5, monthly: { from: '2026-03', day: 31 } });
  });

  it('환전의 낸 돈은 비워도 된다', () => {
    expect(cleanFund({ ...swap, receivedCurrency: ' jpy ', separate: true })).toStrictEqual({
      ...swap,
      separate: true,
    });
  });

  it('나중 빌드가 더한 칸은 지키고 넘긴다', () => {
    expect(cleanFund({ kind: 'save', amount: 5, later: 1 } as FundInput)).toHaveProperty('later', 1);
  });

  it.each<[string, FundInput]>([
    ['금액 없음', { kind: 'save' }],
    ['0원', { kind: 'save', amount: 0 }],
    ['음수', { kind: 'save', amount: -1 }],
    ['NaN', { kind: 'save', amount: Number.NaN }],
    ['1억', { kind: 'save', amount: 100_000_000 }],
    ['없는 날짜', { kind: 'save', amount: 1, date: '2026-02-31' }],
    ['내용 없는 지출', { kind: 'spend', amount: 1, label: ' ' }],
    ['받은 돈 없는 환전', { ...swap, received: undefined }],
    ['통화 없는 환전', { ...swap, receivedCurrency: '' }],
    ['낸 돈이 0인 환전', { ...swap, amount: 0 }],
    ['0일', { kind: 'save', amount: 1, monthly: { from: '2026-03', day: 0 } }],
    ['32일', { kind: 'save', amount: 1, monthly: { from: '2026-03', day: 32 } }],
    ['13월', { kind: 'save', amount: 1, monthly: { from: '2026-13', day: 1 } }],
    ['두 자리 연도', { kind: 'save', amount: 1, monthly: { from: '0026-03', day: 1 } }],
    ['시작보다 이른 끝', { kind: 'save', amount: 1, monthly: { from: '2026-03', day: 1, until: '2026-02' } }],
  ])('거절: %s', (_name, input) => {
    expect(cleanFund(input)).toBeNull();
  });
});
