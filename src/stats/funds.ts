/**
 * 자금 한 줄의 규칙 (M65) — 검증, 매월 횟수, 예정, 줄 순서.
 *
 * 전부 순수 함수이고 오늘(`YYYY-MM-DD`, 기기의 달력 날짜)을 인자로 받는다.
 */

import type { FundEntry, Millis, Trip } from '../types/models';
import { todayIso } from '../timeline/today';
import { isIsoDate } from '../utils/flights';
import { isValidExpenseAmount } from '../utils/money';

/** 여행 하나가 들 수 있는 살아 있는 항목 수. */
export const MAX_FUNDS_PER_TRIP = 300;

/** 사람이 적는 칸 — 나머지는 스토어가 채운다. */
export type FundInput = Omit<FundEntry, 'id' | 'createdAt' | 'updatedAt' | 'deletedAt'>;

export type FundMonthly = NonNullable<FundEntry['monthly']>;

/** 월 칸에 연도를 두 자리만 치면 `0026-05`가 온다. 그대로 두면 2만 번 쌓인다. */
const MONTH_RE = /^20\d{2}-(0[1-9]|1[0-2])$/;

const isValidMonthly = ({ from, day, until }: FundMonthly): boolean =>
  MONTH_RE.test(from) &&
  Number.isInteger(day) &&
  day >= 1 &&
  day <= 31 &&
  (!until || (MONTH_RE.test(until) && until >= from));

/**
 * 저장할 모양으로 다듬는다. 저장하면 안 되는 값이면 `null`.
 *
 * 빈 칸과 그 종류에 없는 칸은 키째로 없앤다. 모르는 키는 그대로 둔다 — 나중
 * 빌드가 더한 칸을 이 빌드의 수정이 지우면 안 된다.
 */
export function cleanFund<T extends FundInput>(raw: T): T | null {
  const { kind, amount, date, monthly, received } = raw;
  const label = raw.label?.trim();
  const currency = raw.receivedCurrency?.trim().toUpperCase();
  const exchange = kind === 'exchange';
  const repeat = kind === 'save' ? monthly : undefined;

  if (amount === undefined ? !exchange : !isValidExpenseAmount(amount)) return null;
  if (date && !isIsoDate(date)) return null;
  if (kind === 'spend' && !label) return null;
  if (repeat && !isValidMonthly(repeat)) return null;
  if (exchange && !(isValidExpenseAmount(received) && currency)) return null;

  const next: T = {
    ...raw,
    label: label || undefined,
    date: repeat ? undefined : date || undefined,
    by: raw.by?.trim() || undefined,
    monthly: repeat && {
      from: repeat.from,
      day: repeat.day,
      ...(repeat.until ? { until: repeat.until } : {}),
    },
    received: exchange ? received : undefined,
    receivedCurrency: exchange ? currency : undefined,
    separate: exchange && raw.separate ? true : undefined,
  };
  for (const key of Object.keys(next) as (keyof T)[]) {
    if (next[key] === undefined) delete next[key];
  }
  return next;
}

/** `2026-05` → 달의 일련번호. 뒤에 날이 붙어 있어도 된다. */
const monthIndex = (iso: string): number => Number(iso.slice(0, 4)) * 12 + Number(iso.slice(5, 7)) - 1;

/** `addMonths('2026-11', 3)` → `'2027-02'`. */
export function addMonths(month: string, count: number): string {
  const index = monthIndex(month) + count;
  return `${Math.floor(index / 12)}-${String((index % 12) + 1).padStart(2, '0')}`;
}

/** `monthBefore('2026-01')` → `'2025-12'`. */
export const monthBefore = (month: string): string => addMonths(month, -1);

/**
 * 오늘까지 몇 번 넣었나.
 *
 * 납입일 당일을 세고, 31일로 적으면 짧은 달은 말일이다. 여행 날짜는 보지 않는다 —
 * 일정을 고쳤다고 이미 모은 돈이 줄면 안 된다.
 */
export function monthlyCount({ from, day, until }: FundMonthly, today: string): number {
  const now = monthIndex(today);
  const lastDay = new Date(Date.UTC(Math.floor(now / 12), (now % 12) + 1, 0)).getUTCDate();
  const paid = Number(today.slice(8, 10)) >= Math.min(day, lastDay) ? now : now - 1;
  const last = until ? Math.min(paid, monthIndex(until)) : paid;
  return Math.max(last - monthIndex(from) + 1, 0);
}

/** 아직 오지 않은 돈인가 — 보이되 합계에는 넣지 않는다. */
export function isPlanned(entry: FundEntry, today: string): boolean {
  if (entry.monthly) return monthlyCount(entry.monthly, today) === 0;
  return entry.date !== undefined && entry.date > today;
}

/** 어떤 시각이 이 기기에서 며칠이었나. */
export const isoDayOf = (at: Millis): string => todayIso(new Date(at));

/** 이 줄이 서는 날. 매월은 첫 납입일, 날짜를 안 적었으면 적은 날이다. */
export function fundDay(entry: FundEntry): string {
  if (entry.monthly) return `${entry.monthly.from}-${String(entry.monthly.day).padStart(2, '0')}`;
  return entry.date ?? isoDayOf(entry.createdAt);
}

/** 지우지 않은 항목을 날짜 순으로 — 예정은 저절로 아래에 선다. */
export function liveFunds(trip: Trip | undefined): FundEntry[] {
  return Object.values(trip?.funds ?? {})
    .filter((entry) => entry.deletedAt === undefined)
    .sort((a, b) => {
      const [left, right] = [fundDay(a), fundDay(b)];
      if (left !== right) return left < right ? -1 : 1;
      return a.createdAt - b.createdAt || (a.id < b.id ? -1 : 1);
    });
}
