import { useState } from 'react';
import { isProfileId, profileDef, useProfileDefs } from '../../profile/profile';
import {
  MAX_FUNDS_PER_TRIP,
  addMonths,
  cleanFund,
  liveFunds,
  monthlyCount,
  type FundInput,
} from '../../stats/funds';
import { UNDO_DESTRUCTIVE_MS, useUndoStore } from '../../stores/undoStore';
import { useWorkspaceStore } from '../../stores/workspaceStore';
import type { FundEntry, Trip } from '../../types/models';
import {
  CURRENCIES,
  MAX_AMOUNT,
  formatBudget,
  formatRate,
  isValidExpenseAmount,
} from '../../utils/money';
import { numberOrUndefined } from '../common/CardLedger';
import Select from '../common/Select';
import Sheet from '../common/Sheet';
import {
  DANGER_TEXT_BUTTON_CLASS,
  INPUT_CLASS,
  LABEL_CLASS,
  PRIMARY_BUTTON_CLASS,
  withoutMarginTop,
} from '../common/formStyles';
import { useSubmitLock } from '../common/useSubmitLock';

type FundKind = FundEntry['kind'];

const NOUN: Record<FundKind, string> = { save: '모은 돈', spend: '쓴 돈', exchange: '환전' };

const LABEL_EXAMPLE: Record<FundKind, string> = {
  save: '예) 보너스',
  spend: '예) 여행자 보험',
  exchange: '예) 공항에서 바꾼 돈',
};

const FULL_NOTICE = `한 여행에 ${MAX_FUNDS_PER_TRIP}개까지 적을 수 있어요. 안 쓰는 줄을 지워 주세요.`;

/** 시작 달로 고를 수 있는 폭 — 지난 두 해와 앞으로 한 해. */
const MONTHS_BACK = 24;
const MONTHS_AHEAD = 12;

const HINT_CLASS = 'mt-2 text-micro font-normal text-ink-faint';

const monthLabel = (month: string): string =>
  `${Number(month.slice(0, 4))}년 ${Number(month.slice(5))}월`;

/** `first`부터 `last`까지의 달들. */
function monthsBetween(first: string, last: string): string[] {
  const months: string[] = [];
  for (let month = first; month <= last; month = addMonths(month, 1)) months.push(month);
  return months;
}

const earliest = (a: string, b?: string): string => (b && b < a ? b : a);
const latest = (a: string, b?: string): string => (b && b > a ? b : a);

interface SegmentedProps<T extends string> {
  value: T;
  options: readonly (readonly [value: T, label: string, testId: string])[];
  onChange: (next: T) => void;
}

/** 둘 중 하나 — 시트 마법사의 그 모양. 누르는 자리만 상자 높이(44px)까지 넓힌다. */
function Segmented<T extends string>({ value, options, onChange }: SegmentedProps<T>) {
  return (
    <div className="flex w-full rounded-md bg-sunken p-1">
      {options.map(([option, label, testId]) => (
        <button
          key={option}
          type="button"
          data-testid={testId}
          aria-pressed={value === option}
          onClick={() => onChange(option)}
          className={[
            'relative flex h-9 min-w-0 flex-1 items-center justify-center rounded-md text-label',
            "before:absolute before:-inset-y-1 before:inset-x-0 before:content-['']",
            'transition-colors duration-[140ms] ease-quick',
            value === option ? 'bg-surface text-ink shadow-raise' : 'text-ink-muted',
          ].join(' ')}
        >
          {label}
        </button>
      ))}
    </div>
  );
}

interface AmountFieldProps {
  testId: string;
  label: string;
  value: string;
  currency: string;
  onChange: (next: string) => void;
  autoFocus?: boolean;
  placeholder?: string;
  /** 같은 줄에 서는 것 — 받은 외화의 통화. */
  beside?: React.ReactNode;
}

function AmountField(props: AmountFieldProps) {
  const { testId, label, value, currency, onChange, autoFocus, placeholder, beside } = props;
  const problem = value.trim() !== '' && !isValidExpenseAmount(numberOrUndefined(value));
  return (
    <div>
      <label className={LABEL_CLASS} htmlFor={testId}>
        {label}
      </label>
      <div className="mt-2 flex gap-2">
        <input
          id={testId}
          data-testid={testId}
          value={value}
          autoFocus={autoFocus}
          inputMode="decimal"
          aria-invalid={problem}
          onChange={(event) => onChange(event.target.value)}
          placeholder={placeholder}
          className={`${withoutMarginTop(INPUT_CLASS)} min-w-0 ${
            problem ? 'border-danger focus:border-danger' : ''
          }`}
        />
        {beside}
      </div>
      {problem ? (
        <p data-testid={`${testId}-error`} className="mt-2 text-micro font-normal text-danger">
          금액은 0보다 크고 {formatBudget(MAX_AMOUNT, currency)} 이하여야 해요.
        </p>
      ) : null}
    </div>
  );
}

interface FundSheetProps {
  trip: Trip;
  kind: FundKind;
  /** 없으면 새로 적는다. */
  entry?: FundEntry;
  /** 기기의 달력 날짜. */
  today: string;
  /** 여행의 첫날 — 새 적립의 끝 달을 채운다. */
  startDate?: string;
  onClose: () => void;
}

/** 돈 한 줄을 적고 고치는 시트 (M65). 켜져 있는 동안만 마운트한다. */
export default function FundSheet({
  trip,
  kind,
  entry,
  today,
  startDate,
  onClose,
}: FundSheetProps) {
  const addFund = useWorkspaceStore((s) => s.addFund);
  const updateFund = useWorkspaceStore((s) => s.updateFund);
  const changeFundFromThisMonth = useWorkspaceStore((s) => s.changeFundFromThisMonth);
  const removeFund = useWorkspaceStore((s) => s.removeFund);
  const restoreFund = useWorkspaceStore((s) => s.restoreFund);
  const people = useProfileDefs();

  const thisMonth = today.slice(0, 7);
  const tripMonth = startDate?.slice(0, 7);

  const [amount, setAmount] = useState(entry?.amount === undefined ? '' : String(entry.amount));
  const [label, setLabel] = useState(entry?.label ?? '');
  const [date, setDate] = useState(entry ? (entry.date ?? '') : today);
  const [by, setBy] = useState(entry?.by ?? '');

  const [repeat, setRepeat] = useState(entry?.monthly !== undefined);
  const [from, setFrom] = useState(entry?.monthly?.from ?? thisMonth);
  const [day, setDay] = useState(entry?.monthly?.day ?? Number(today.slice(8)));
  const [until, setUntil] = useState(
    entry?.monthly
      ? (entry.monthly.until ?? '')
      : tripMonth && tripMonth >= thisMonth
        ? tripMonth
        : '',
  );
  /** 이미 쌓인 적립의 금액을 고칠 때, 새 금액을 언제부터 셀 것인가. */
  const [scope, setScope] = useState<'now' | 'all'>('now');

  const [received, setReceived] = useState(
    entry?.received === undefined ? '' : String(entry.received),
  );
  const [currency, setCurrency] = useState(
    entry?.receivedCurrency ??
      trip.localCurrency ??
      CURRENCIES.find((option) => option.code !== trip.currency)!.code,
  );
  const [separate, setSeparate] = useState(entry?.separate === true);

  const monthly = kind === 'save' && repeat;
  const exchange = kind === 'exchange';
  const base = trip.currency === 'KRW' ? '원화' : trip.currency;

  const values: FundInput = {
    kind,
    amount: numberOrUndefined(amount),
    label: label.trim() || undefined,
    date: monthly ? undefined : date || undefined,
    by: by || undefined,
    monthly: monthly ? { from, day, ...(until ? { until } : {}) } : undefined,
    received: exchange ? numberOrUndefined(received) : undefined,
    receivedCurrency: exchange ? currency : undefined,
    separate: exchange && separate ? true : undefined,
  };
  /**
   * 고친 칸만 저장한다. 시트를 열어 둔 사이 동행이 같은 줄을 고칠 수 있고, 통째로
   * 저장하면 건드리지 않은 칸까지 옛 값으로 되돌린다 (카드 시트와 같다).
   */
  const [opened] = useState(values);
  const changed = Object.fromEntries(
    Object.entries(values).filter(
      ([key, value]) => JSON.stringify(value) !== JSON.stringify(opened[key as keyof FundInput]),
    ),
  ) as Partial<Omit<FundInput, 'kind'>>;

  const before = entry?.monthly;
  /** 지난달까지 쌓인 것이 있고 이번 달에도 이어지는 적립만 나눌 수 있다. */
  const splits =
    before !== undefined &&
    before.from < thisMonth &&
    'amount' in changed &&
    (!until || until >= thisMonth);

  const full = !entry && liveFunds(trip).length >= MAX_FUNDS_PER_TRIP;
  // 환전의 낸 돈은 비워도 되므로, 잘못 친 글자가 빈칸으로 저장되지 않게 따로 본다.
  const amountTyped = amount.trim() === '' || isValidExpenseAmount(values.amount);
  const canSave = !full && amountTyped && cleanFund(values) !== null;

  const once = useSubmitLock();

  const save = (): void => {
    if (!canSave) return;
    once(() => {
      onClose();
      if (!entry) {
        addFund(trip.id, values);
        return;
      }
      if (Object.keys(changed).length === 0) return;
      const saved =
        splits && scope === 'now'
          ? changeFundFromThisMonth(trip.id, entry.id, changed) !== null
          : updateFund(trip.id, entry.id, changed);
      if (saved) return;
      // 고치는 사이 동행이 지운 줄이다. 쓴 것을 말없이 버리지 않는다.
      const id = addFund(trip.id, values);
      if (id) {
        useUndoStore
          .getState()
          .offer('그사이 지워진 줄이라 새로 적었어요', () => removeFund(trip.id, id));
      } else {
        useUndoStore.getState().notify(FULL_NOTICE, UNDO_DESTRUCTIVE_MS);
      }
    });
  };

  const remove = (): void => {
    if (!entry) return;
    once(() => {
      onClose();
      removeFund(trip.id, entry.id);
      const name = entry.label ? ` 「${entry.label}」` : '';
      useUndoStore
        .getState()
        .offer(
          `${NOUN[kind]}${name} 삭제됨`,
          () => restoreFund(trip.id, entry.id),
          UNDO_DESTRUCTIVE_MS,
        );
    });
  };

  const count = monthly ? monthlyCount({ from, day, ...(until ? { until } : {}) }, today) : 0;

  const labelField = (
    <div>
      <label className={LABEL_CLASS} htmlFor="fund-label">
        {kind === 'spend' ? '내용' : '내용 (선택)'}
      </label>
      <input
        id="fund-label"
        data-testid="fund-label"
        value={label}
        onChange={(event) => setLabel(event.target.value)}
        placeholder={LABEL_EXAMPLE[kind]}
        className={INPUT_CLASS}
      />
    </div>
  );

  const dateField = (
    <div>
      <label className={LABEL_CLASS} htmlFor="fund-date">
        날짜
      </label>
      <input
        id="fund-date"
        data-testid="fund-date"
        type="date"
        value={date}
        onChange={(event) => setDate(event.target.value)}
        className={INPUT_CLASS}
      />
      {date > today ? (
        <p data-testid="fund-planned" className={HINT_CLASS}>
          그날이 올 때까지 「예정」으로 두고 합계에 넣지 않아요.
        </p>
      ) : null}
    </div>
  );

  const byField = (
    <div>
      <label className={LABEL_CLASS} htmlFor="fund-by">
        누가
      </label>
      <Select
        id="fund-by"
        data-testid="fund-by"
        value={by}
        onChange={(event) => setBy(event.target.value)}
        className="mt-2"
      >
        <option value="">함께</option>
        {people.map((person) => (
          <option key={person.id} value={person.id}>
            {person.label}
          </option>
        ))}
        {/* 그사이 여행에서 빠진 사람의 줄. */}
        {entry?.by && !people.some((person) => person.id === entry.by) ? (
          <option value={entry.by}>
            {isProfileId(entry.by) ? profileDef(entry.by).label : '일행'}
          </option>
        ) : null}
      </Select>
    </div>
  );

  return (
    <Sheet
      title={`${NOUN[kind]} ${entry ? '수정' : '적기'}`}
      onClose={onClose}
      draft={Object.keys(changed).length > 0}
      testId="fund-sheet"
      footer={
        <>
          {full ? (
            <p data-testid="fund-full" className="mb-2 text-label font-normal text-danger">
              {FULL_NOTICE}
            </p>
          ) : null}
          <div className="flex items-center justify-between gap-2">
            {entry ? (
              <button
                type="button"
                data-testid="fund-delete"
                onClick={remove}
                className={DANGER_TEXT_BUTTON_CLASS}
              >
                삭제
              </button>
            ) : null}
            <button
              type="button"
              data-testid="fund-save"
              onClick={save}
              disabled={!canSave}
              className={`flex-1 ${PRIMARY_BUTTON_CLASS}`}
            >
              {entry ? '저장' : '추가'}
            </button>
          </div>
        </>
      }
    >
      <form
        onSubmit={(event) => {
          event.preventDefault();
          save();
        }}
        className="space-y-6"
      >
        {/* 카드와 같은 돈을 또 적으면 두 번 세어진다 — 적기 전에 읽히는 자리에 둔다. */}
        {kind === 'spend' ? (
          <p className="text-label font-normal text-ink-muted">
            카드에 적은 지출은 저절로 모여요. 카드가 없는 돈만 적어 주세요.
          </p>
        ) : null}

        {kind === 'save' && !entry ? (
          <Segmented
            value={repeat ? 'monthly' : 'once'}
            options={[
              ['once', '한 번', 'fund-once'],
              ['monthly', '매월', 'fund-monthly'],
            ]}
            onChange={(next) => setRepeat(next === 'monthly')}
          />
        ) : null}

        {exchange ? (
          <>
            <AmountField
              testId="fund-received"
              label="받은 외화"
              value={received}
              currency={currency}
              onChange={setReceived}
              autoFocus={!entry}
              placeholder="예) 100000"
              beside={
                <Select
                  data-testid="fund-currency"
                  aria-label="통화"
                  value={currency}
                  onChange={(event) => setCurrency(event.target.value)}
                  className="w-36 shrink-0"
                >
                  {CURRENCIES.filter(
                    ({ code }) => code !== trip.currency || code === entry?.receivedCurrency,
                  ).map((option) => (
                    <option key={option.code} value={option.code}>
                      {option.label}
                    </option>
                  ))}
                </Select>
              }
            />
            <div>
              <span className={`${LABEL_CLASS} mb-2`}>어디서 났나요?</span>
              <Segmented
                value={separate ? 'separate' : 'saved'}
                options={[
                  ['saved', '모은 돈에서 바꿨어요', 'fund-source-saved'],
                  ['separate', '따로 있던 돈이에요', 'fund-source-separate'],
                ]}
                onChange={(next) => setSeparate(next === 'separate')}
              />
              <p data-testid="fund-source-hint" className={HINT_CLASS}>
                {!separate
                  ? '모은 돈이 외화로 바뀐 것이라 더하지 않아요.'
                  : values.amount === undefined
                    ? `${base} 값을 적으면 모은 돈에 더해요.`
                    : '모은 돈에 더해요.'}
              </p>
            </div>
          </>
        ) : null}

        <div>
          <AmountField
            testId="fund-amount"
            label={monthly ? '한 달 금액' : exchange ? '낸 돈 (선택)' : '금액'}
            value={amount}
            currency={trip.currency}
            onChange={setAmount}
            autoFocus={!entry && !exchange}
            placeholder={exchange ? '예) 912000' : '예) 200000'}
          />
          {exchange && isValidExpenseAmount(values.amount) && isValidExpenseAmount(values.received) ? (
            <p data-testid="fund-rate" className={`${HINT_CLASS} tabular-nums`}>
              {formatRate(values.amount / values.received, currency, trip.currency)}
            </p>
          ) : null}
          {splits ? (
            <div className="mt-3">
              <Segmented
                value={scope}
                options={[
                  ['now', '이번 달부터', 'fund-scope-now'],
                  ['all', '처음부터', 'fund-scope-all'],
                ]}
                onChange={setScope}
              />
              <p data-testid="fund-scope-hint" className={HINT_CLASS}>
                {scope === 'now'
                  ? '지난달까지 모은 돈은 그대로 두고, 이번 달부터 새 금액이에요.'
                  : '지난달까지 모은 돈도 새 금액으로 다시 계산해요.'}
              </p>
            </div>
          ) : null}
        </div>

        {exchange ? (
          <>
            {dateField}
            {byField}
            {labelField}
          </>
        ) : monthly ? (
          <>
            {labelField}
            {byField}
            <div className="grid grid-cols-2 gap-x-2">
              <div>
                <label className={LABEL_CLASS} htmlFor="fund-from">
                  시작 달
                </label>
                <Select
                  id="fund-from"
                  data-testid="fund-from"
                  value={from}
                  onChange={(event) => {
                    const next = event.target.value;
                    setFrom(next);
                    if (until && until < next) setUntil(next);
                  }}
                  className="mt-2"
                >
                  {monthsBetween(
                    earliest(addMonths(thisMonth, -MONTHS_BACK), before?.from),
                    latest(addMonths(thisMonth, MONTHS_AHEAD), before?.from),
                  ).map((month) => (
                    <option key={month} value={month}>
                      {monthLabel(month)}
                    </option>
                  ))}
                </Select>
              </div>
              <div>
                <label className={LABEL_CLASS} htmlFor="fund-until">
                  끝 달
                </label>
                <Select
                  id="fund-until"
                  data-testid="fund-until"
                  value={until}
                  onChange={(event) => setUntil(event.target.value)}
                  className="mt-2"
                >
                  <option value="">없음</option>
                  {monthsBetween(
                    from,
                    latest(latest(addMonths(from, MONTHS_BACK), tripMonth), before?.until),
                  ).map((month) => (
                    <option key={month} value={month}>
                      {monthLabel(month)}
                    </option>
                  ))}
                </Select>
              </div>
            </div>
            <div>
              <label className={LABEL_CLASS} htmlFor="fund-day">
                매월 며칠
              </label>
              <Select
                id="fund-day"
                data-testid="fund-day"
                value={day}
                onChange={(event) => setDay(Number(event.target.value))}
                className="mt-2"
              >
                {Array.from({ length: 31 }, (_, index) => index + 1).map((option) => (
                  <option key={option} value={option}>
                    {option}일
                  </option>
                ))}
              </Select>
              <p data-testid="fund-count" data-count={count} className={HINT_CLASS}>
                {count > 0
                  ? `지금까지 ${count}번 넣은 셈이에요.`
                  : '첫 납입일이 오면 세기 시작해요.'}
                {day > 28 ? ' 그 날짜가 없는 달은 말일이에요.' : ''}
              </p>
            </div>
          </>
        ) : (
          <>
            {labelField}
            {dateField}
            {byField}
          </>
        )}

        <p className="text-micro font-normal text-ink-faint">
          여기에 적은 것은 일행 모두에게 보여요.
        </p>

        {/* 버튼을 하나 더 보이지 않고 Enter로 저장한다. */}
        <button type="submit" className="hidden" aria-hidden="true" tabIndex={-1} />
      </form>
    </Sheet>
  );
}
