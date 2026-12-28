import { useMemo, useState, type ComponentProps, type ReactNode } from 'react';
import { useIsDesktop } from '../../hooks/useMediaQuery';
import { useNowTick } from '../../hooks/useNowTick';
import { isProfileId, resolveProfile } from '../../profile/profile';
import {
  tripStats,
  type CardLine,
  type CurrencyLine,
  type ExchangeLine,
  type FundLine,
  type TripStats,
} from '../../stats/tripStats';
import { useServerStateStore } from '../../stores/serverState';
import { useUiStore } from '../../stores/uiStore';
import { useWorkspaceStore } from '../../stores/workspaceStore';
import { todayIso } from '../../timeline/today';
import type { FundEntry, Id } from '../../types/models';
import { diffDaysIso } from '../../utils/flights';
import { formatBudget, formatLocalAmount, formatRate } from '../../utils/money';
import AmountBar from '../common/AmountBar';
import Avatar from '../common/Avatar';
import Icon, { CardSign, CardTitleText, EmojiIcon } from '../common/Icon';
import PatchNotesButton from '../common/PatchNotesButton';
import SyncStatusChip from '../common/SyncStatusChip';
import {
  CARD_SURFACE_CLASS,
  GHOST_BUTTON_CLASS,
  PAGE_ACTIONS_CLASS,
  PAGE_HEADER_CLASS,
  PAGE_SUBTITLE_CLASS,
  PAGE_TITLE_CLASS,
  PRIMARY_BUTTON_CLASS,
  SECONDARY_BUTTON_CLASS,
  SECTION_TITLE_CLASS,
  withoutPadX,
} from '../common/formStyles';
import FundSheet from './FundSheet';

type FundKind = FundEntry['kind'];

/** 여행을 아직 안 골랐을 때 — 보드·메모·드로우와 같은 화면이다. */
function TripPrompt() {
  const workspace = useWorkspaceStore((s) => s.workspace);
  const setTab = useUiStore((s) => s.setTab);
  const setActiveTrip = useUiStore((s) => s.setActiveTrip);
  const trips = useMemo(
    () => Object.values(workspace.trips).sort((a, b) => b.createdAt - a.createdAt),
    [workspace.trips],
  );

  return (
    <section
      data-testid="view-stats"
      className="mx-auto flex w-full max-w-md shrink-0 flex-col items-center gap-4 px-6 pb-16 pt-12 text-center"
    >
      <Icon name="chart" size={24} className="text-ink-faint" />
      <h1 className="shrink-0 whitespace-nowrap text-title text-ink">통계</h1>
      <p className="text-label font-normal text-ink-muted">
        {trips.length > 0 ? '어떤 여행의 통계를 볼까요?' : '먼저 여행을 만들면 통계가 열려요.'}
      </p>

      {trips.length > 0 ? (
        <ul data-testid="stats-trip-picker" className="mt-1 w-full space-y-2">
          {trips.map((trip) => (
            <li key={trip.id}>
              <button
                type="button"
                data-testid="stats-trip-option"
                data-trip-id={trip.id}
                onClick={() => setActiveTrip(trip.id)}
                className={`${SECONDARY_BUTTON_CLASS} w-full justify-start`}
              >
                <span className="min-w-0 flex-1 truncate text-left">{trip.title}</span>
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <button
          type="button"
          data-testid="stats-goto-trips"
          onClick={() => setTab('trips')}
          className={PRIMARY_BUTTON_CLASS}
        >
          여행 만들러 가기
        </button>
      )}
    </section>
  );
}

/** `8/1`, 올해가 아니면 `2025/8/1`. */
function dayText(iso: string, today: string): string {
  const [year, month, day] = iso.split('-').map(Number);
  const short = `${month}/${day}`;
  return iso.slice(0, 4) === today.slice(0, 4) ? short : `${year}/${short}`;
}

/** `3월`, 올해가 아니면 `2025년 3월`. */
function monthText(month: string, today: string): string {
  const short = `${Number(month.slice(5))}월`;
  return month.slice(0, 4) === today.slice(0, 4) ? short : `${Number(month.slice(0, 4))}년 ${short}`;
}

/** 여러 통화는 나란히 — `¥100,000 · $200`. */
const currenciesText = (totals: readonly CurrencyLine[]): string =>
  totals.map(({ currency, received }) => formatLocalAmount(received, currency)).join(' · ');

/** 원·엔·동은 받침이 있어 「으로」, 달러·유로·바트는 「로」. */
const particle = (currency: string): string => (/^(KRW|JPY|VND)$/.test(currency) ? '으로' : '로');

/** 줄 아래에 「·」로 이어 붙일 마디들. 빈 것은 빠진다. */
type Note = readonly (string | false | undefined)[];

/**
 * 「·」로 잇는 마디들. 줄은 마디에서만 바뀌고, 점은 저마다 앞에 달고 있어 줄 머리에
 * 온 것은 왼쪽 밖으로 잘린다 — 줄 끝에 점만 덩그러니 남지 않는다.
 */
function Dotted({ parts }: { parts: readonly ReactNode[] }) {
  return (
    <span className="block overflow-x-clip">
      <span className="-ml-2.5 flex flex-wrap">
        {parts.map((part, index) => (
          <span
            key={index}
            className="relative max-w-full pl-2.5 before:absolute before:left-0 before:w-2.5 before:text-center before:content-['·']"
          >
            {part}
          </span>
        ))}
      </span>
    </span>
  );
}

interface MoneyRowProps extends Omit<ComponentProps<'button'>, 'title'> {
  title: ReactNode;
  amount: string;
  /** 줄 아래의 작은 글. 금액 밑까지 온 폭을 쓰고, 마디에서만 줄이 바뀐다. */
  note?: Note;
  /** 앞에 서는 20px 표지. */
  sign?: ReactNode;
  /** 표지가 없어도 표지가 있는 줄과 글을 맞춘다. */
  inset?: boolean;
  /** 아래에 딸린 줄을 거느린 줄. */
  heading?: boolean;
  /** 합계에 들지 않은 줄. */
  faint?: boolean;
  /** 펼치는 줄이면 지금 펼쳐져 있는가. */
  open?: boolean;
}

/**
 * 이 화면의 모든 줄. 첫 줄에 서는 것은 전부 20px 한 칸의 가운데에 서고(HANDOFF의
 * 줄 맞춤 규칙), 화살표는 이름 뒤에 붙여 금액의 오른쪽 끝을 비워 둔다.
 */
function MoneyRow({
  title,
  amount,
  note = [],
  sign,
  inset,
  heading,
  faint,
  open,
  onClick,
  ...rest
}: MoneyRowProps) {
  const tone = faint ? 'text-ink-faint' : 'text-ink';
  const Tag = (onClick ? 'button' : 'div') as 'button';
  const parts = note.filter(Boolean);
  return (
    <Tag
      {...rest}
      {...(onClick ? { type: 'button', onClick } : {})}
      aria-expanded={open}
      className={[
        'grid w-full grid-cols-[minmax(0,1fr)_auto] gap-x-3 px-4 py-3 text-left text-label',
        onClick
          ? '-outline-offset-2 transition-colors duration-[140ms] ease-quick hover:bg-sunken'
          : '',
      ].join(' ')}
    >
      <span className={`flex min-w-0 items-start gap-2 ${inset && !sign ? 'pl-7' : ''}`}>
        {sign}
        <span
          className={`min-w-0 break-words leading-5 ${tone} ${
            heading ? 'font-semibold' : 'font-normal'
          } ${open === undefined ? 'line-clamp-2' : ''}`}
        >
          {title}
          {open === undefined ? null : (
            <Icon
              name={open ? 'chevron-up' : 'chevron-down'}
              size={16}
              // 글을 따라 흐른다 — 이름이 두 줄이 되어도 마지막 글자 뒤에 선다.
              className="-mt-0.5 ml-1 inline-block align-middle text-ink-faint"
            />
          )}
        </span>
      </span>
      <span className={`leading-5 tabular-nums ${tone} ${heading ? 'font-semibold' : 'font-normal'}`}>
        {amount}
      </span>
      {parts.length > 0 ? (
        <span
          className={`col-span-2 mt-0.5 break-words text-micro font-normal tabular-nums text-ink-faint ${
            inset || sign ? 'pl-7' : ''
          }`}
        >
          <Dotted parts={parts} />
        </span>
      ) : null}
    </Tag>
  );
}

interface SectionProps {
  title: string;
  testId: string;
  /** 있으면 제목 옆에 「추가」가 선다. */
  onAdd?: () => void;
  addTestId?: string;
  /** 비었을 때의 한 줄. 있으면 `children` 대신 이것만 보인다. */
  empty?: string | false;
  children?: ReactNode;
}

function Section({ title, testId, onAdd, addTestId, empty, children }: SectionProps) {
  return (
    <section
      data-testid={testId}
      aria-label={title}
      className={`${CARD_SURFACE_CLASS} overflow-hidden`}
    >
      <div className="flex h-13 items-center justify-between pl-4 pr-2 pt-1">
        <h2 className="text-title text-ink">{title}</h2>
        {onAdd ? (
          <button
            type="button"
            data-testid={addTestId}
            aria-label={`${title} 추가`}
            onClick={onAdd}
            className={`${withoutPadX(GHOST_BUTTON_CLASS)} px-2`}
          >
            <Icon name="plus" size={16} />
            추가
          </button>
        ) : null}
      </div>
      {empty ? (
        <p className="px-4 pb-4 text-label font-normal text-ink-faint">{empty}</p>
      ) : (
        <div className="divide-y divide-line border-t border-line">{children}</div>
      )}
    </section>
  );
}

interface GraphLine {
  key: string;
  name: string;
  amount: number;
  /** 표지가 없는 줄도 자리는 비워 둔다 — 이름의 왼쪽이 맞는다. */
  sign?: ReactNode;
}

interface GraphProps {
  title: string;
  testId: string;
  lines: readonly GraphLine[];
  /** 비율의 분모. */
  total: number;
  money: (amount: number) => string;
  note?: string;
}

/** 막대 한 묶음. 제일 큰 줄이 끝까지 차고, 비율은 합계에서의 몫이다. */
function Graph({ title, testId, lines, total, money, note }: GraphProps) {
  const max = Math.max(...lines.map((line) => line.amount));
  return (
    <div data-testid={testId} className="px-4 py-4">
      <h3 className={SECTION_TITLE_CLASS}>{title}</h3>
      <ul className="mt-3 space-y-3">
        {lines.map(({ key, name, amount, sign }) => {
          const share = (amount / total) * 100;
          // 「100%」 옆에 다른 줄이 서지 않게 — 전부가 아니면 99%까지다.
          const percent = share < 1 ? 0 : amount < total ? Math.min(Math.round(share), 99) : 100;
          return (
            <li
              key={key}
              data-testid="stats-graph-row"
              data-key={key}
              data-amount={amount}
              data-percent={percent}
            >
              <div className="flex items-start gap-2 text-label">
                <span className="grid h-5 w-5 shrink-0 place-items-center">{sign}</span>
                <span className="line-clamp-2 min-w-0 flex-1 break-words font-normal leading-5 text-ink">
                  {name}
                </span>
                <span className="shrink-0 font-semibold leading-5 tabular-nums text-ink">
                  <span className="mr-2 text-micro font-normal leading-none text-ink-faint">
                    {percent === 0 ? '1% 미만' : `${percent}%`}
                  </span>
                  {money(amount)}
                </span>
              </div>
              <AmountBar amount={amount} max={max} />
            </li>
          );
        })}
      </ul>
      {note ? <p className="mt-3 text-micro font-normal text-ink-faint">{note}</p> : null}
    </div>
  );
}

interface SummaryProps {
  stats: TripStats;
  currency: string;
  /** 떠나기 전인가 — 환전해 둔 돈은 그때만 말한다. */
  ahead: boolean;
  onAddSaved: () => void;
}

function Summary({ stats, currency, ahead, onAddSaved }: SummaryProps) {
  const { saved, spent, remaining, upcoming, exchange } = stats;
  const money = (amount: number): string => formatBudget(amount, currency);
  const hasSaved = stats.stage === 'saved';
  const percent = Math.round((spent.total / saved.total) * 100);
  const afterAll = remaining - upcoming.total;
  const swapped = exchange.fromSaved;

  return (
    <section
      data-testid="stats-summary"
      data-stage={stats.stage}
      aria-label="요약"
      className={`${CARD_SURFACE_CLASS} px-4 py-4`}
    >
      {hasSaved ? (
        <>
          <p className="text-label text-ink-muted">남은 돈</p>
          <p
            data-testid="stats-remaining"
            data-amount={remaining}
            className={`text-display tabular-nums ${remaining < 0 ? 'text-danger' : 'text-ink'}`}
          >
            {remaining < 0 ? `${money(-remaining)} 모자라요` : money(remaining)}
          </p>
          <p className="text-micro font-normal text-ink-faint">모은 돈 − 쓴 돈</p>

          <div className="mt-4 grid grid-cols-2 divide-x divide-line">
            {(
              [
                ['모은 돈', saved.total, 'stats-saved-total'],
                ['쓴 돈', spent.total, 'stats-spent-total'],
              ] as const
            ).map(([name, amount, testId]) => (
              <div key={testId} className="min-w-0 pr-3 last:pl-4 last:pr-0">
                <p className="text-micro font-normal text-ink-muted">{name}</p>
                <p
                  data-testid={testId}
                  data-amount={amount}
                  className="mt-0.5 text-label font-semibold tabular-nums text-ink"
                >
                  {money(amount)}
                </p>
              </div>
            ))}
          </div>

          <div className="mt-3 h-2 overflow-hidden rounded-full bg-sunken">
            <div
              className="h-full rounded-full bg-inverse"
              style={{ width: `${Math.min(percent, 100)}%` }}
            />
          </div>
          <p
            data-testid="stats-percent"
            data-percent={percent}
            className="mt-2 text-micro font-normal tabular-nums text-ink-muted"
          >
            {percent.toLocaleString('ko-KR')}% 썼어요
          </p>
        </>
      ) : (
        <>
          <p className="text-label text-ink-muted">쓴 돈</p>
          <p
            data-testid="stats-spent-total"
            data-amount={spent.total}
            className="text-display tabular-nums text-ink"
          >
            {money(spent.total)}
          </p>
        </>
      )}

      <div className="mt-3 space-y-1 text-label font-normal tabular-nums text-ink-muted empty:hidden">
        {hasSaved && ahead && swapped.amount > 0 ? (
          <p data-testid="stats-swapped" data-amount={swapped.amount}>
            이 중 {money(swapped.amount)}은 {currenciesText(swapped.totals)}
            {particle(swapped.totals[swapped.totals.length - 1].currency)} 바꿔 뒀어요
          </p>
        ) : null}
        {upcoming.total > 0 ? (
          <p data-testid="stats-upcoming-note" data-amount={upcoming.total}>
            <Dotted
              parts={[
                `앞으로 낼 돈 ${money(upcoming.total)}`,
                ...(hasSaved
                  ? [`다 내면 ${money(Math.abs(afterAll))} ${afterAll < 0 ? '모자라요' : '남아요'}`]
                  : []),
              ]}
            />
          </p>
        ) : null}
      </div>

      {hasSaved ? null : (
        <button
          type="button"
          data-testid="stats-start-saving"
          onClick={onAddSaved}
          className={`${PRIMARY_BUTTON_CLASS} mt-4 w-full`}
        >
          <Icon name="plus" size={16} />
          모은 돈 적기
        </button>
      )}
    </section>
  );
}

/**
 * 통계 탭 (M65) — 돈이 얼마 모였고, 얼마 나갔고, 얼마 남았나.
 *
 * 숫자는 전부 `stats/tripStats`가 준다. 여기서 다시 세면 결산과 다른 말을 하는
 * 날이 온다.
 */
export default function StatsView() {
  const workspace = useWorkspaceStore((s) => s.workspace);
  const activeTripId = useUiStore((s) => s.activeTripId);
  const setTab = useUiStore((s) => s.setTab);
  const focusCard = useUiStore((s) => s.focusCard);
  const overrides = useServerStateStore((s) => s.profiles);
  const isDesktop = useIsDesktop();
  // 켜 둔 채 자정을 넘기면 납입일과 「예정」이 바뀐다.
  const today = todayIso(useNowTick());

  const [dialog, setDialog] = useState<{ kind: FundKind; entry?: FundEntry } | null>(null);
  /** 펼쳐 둔 묶음들 — 칸 id, `unplaced`, `upcoming`. */
  const [opened, setOpened] = useState<readonly string[]>([]);

  const trip = activeTripId ? workspace.trips[activeTripId] : undefined;
  const stats = useMemo(
    () => (trip ? tripStats(workspace, trip.id, today) : null),
    [workspace, trip, today],
  );

  if (!trip || !stats) return <TripPrompt />;

  const { saved, spent, upcoming, exchange, startDate } = stats;
  const money = (amount: number): string => formatBudget(amount, trip.currency);
  const nameOf = (by: string): string =>
    isProfileId(by) ? resolveProfile(by, overrides).label : '일행';
  const ahead = startDate === undefined || today < startDate;

  const add = (kind: FundKind) => () => setDialog({ kind });
  const isOpen = (key: string): boolean => opened.includes(key);
  const toggle = (key: string) => () =>
    setOpened(isOpen(key) ? opened.filter((other) => other !== key) : [...opened, key]);
  const openCard = (cardId: Id): void => {
    focusCard(cardId);
    setTab('board');
  };

  /** `signed`면 칸의 표지를 앞에 세운다 — 여러 칸의 카드가 섞이는 묶음에서. */
  const cardRow = ({ card, spent: paid, budget }: CardLine, signed: boolean) => {
    const column = workspace.columns[card.columnId];
    return (
      <MoneyRow
        key={card.id}
        data-testid="stats-card-row"
        data-card-id={card.id}
        data-amount={paid || budget}
        title={<CardTitleText title={card.title} signed={signed} />}
        amount={money(paid || budget)}
        // 예약금만 낸 카드는 얼마짜리인지도 함께 보인다.
        note={[paid > 0 && budget > paid && `예산 ${money(budget)}`]}
        sign={
          signed ? (
            <CardSign title={card.title} icon={column?.icon ?? '📌'} color={column?.color} />
          ) : undefined
        }
        inset
        onClick={() => openCard(card.id)}
      />
    );
  };

  const fundRow = (
    line: FundLine,
    text: { title: string; amount: string; note: Note },
    inset = false,
  ) => (
    <MoneyRow
      key={line.entry.id}
      data-testid="stats-fund-row"
      data-fund-id={line.entry.id}
      data-kind={line.entry.kind}
      data-amount={line.amount}
      data-planned={line.planned}
      data-times={line.times}
      title={text.title}
      amount={text.amount}
      note={[...text.note, line.planned && '예정', line.planned && '합계에 넣지 않아요']}
      faint={line.planned}
      inset={inset}
      onClick={() => setDialog({ kind: line.entry.kind, entry: line.entry })}
    />
  );

  const savedRow = (line: FundLine) => {
    const { label, amount = 0, date, by, monthly } = line.entry;
    const each = `매월 ${money(amount)}`;
    const ended = monthly?.until !== undefined && monthly.until < today.slice(0, 7);
    return fundRow(line, {
      title: label ?? (monthly ? each : '모은 돈'),
      // 아직 오지 않은 돈도 얼마인지는 보인다. 흐리게, 합계에는 없이.
      amount: money(line.planned ? amount : line.amount),
      note: [
        monthly && label && each,
        monthly &&
          `${monthText(monthly.from, today)}부터${ended ? ` ${monthText(monthly.until!, today)}까지` : ''}`,
        line.times !== undefined && line.times > 0 && `${ended ? '' : '지금까지 '}${line.times}번`,
        date && dayText(date, today),
        by && nameOf(by),
      ],
    });
  };

  const directRow = (line: FundLine) => {
    const { label, amount = 0, date, by } = line.entry;
    return fundRow(
      line,
      {
        title: label ?? '',
        amount: money(amount),
        note: [date && dayText(date, today), by && nameOf(by)],
      },
      true,
    );
  };

  const exchangeRow = (line: ExchangeLine) => {
    const { label, amount, date, by, separate, received = 0, receivedCurrency = '' } = line.entry;
    const source = separate ? '따로 있던 돈' : '모은 돈에서 바꾼 돈';
    return fundRow(line, {
      title: label ?? source,
      amount: formatLocalAmount(received, receivedCurrency),
      note: [
        label && source,
        amount !== undefined && money(amount),
        line.rate !== undefined && formatRate(line.rate, receivedCurrency, trip.currency),
        date && dayText(date, today),
        by && nameOf(by),
        separate &&
          amount === undefined &&
          `${trip.currency === 'KRW' ? '원화' : trip.currency} 값을 적으면 모은 돈에 더해요`,
      ],
    });
  };

  const personLine = (by: string | undefined, amount: number): GraphLine =>
    by === undefined
      ? { key: 'together', name: '함께', amount }
      : { key: by, name: nameOf(by), amount, sign: <Avatar id={by} /> };

  const graphs = [
    {
      title: '항목별로 쓴 돈',
      testId: 'stats-graph-columns',
      total: spent.total,
      // 아래 「일정에 넣은 카드」의 칸별 금액과 다른 까닭이다.
      note: spent.unplaced.total > 0 ? '보드에만 있는 카드까지 더했어요.' : undefined,
      lines: spent.byColumn.map(
        ({ columnId, column, amount }): GraphLine =>
          columnId === undefined
            ? { key: 'direct', name: '직접 적은 지출', amount }
            : {
                key: columnId,
                name: column?.name ?? '지워진 카테고리',
                amount,
                sign: <EmojiIcon emoji={column?.icon ?? '📌'} color={column?.color} />,
              },
      ),
    },
    {
      title: '사람별로 쓴 돈',
      testId: 'stats-graph-spenders',
      total: spent.total,
      note: '카드의 지출은 낸 사람 기준이에요. 카드의 지출 기록에서 바꿀 수 있어요.',
      lines: spent.byPerson.map(({ by, unsigned, amount }) =>
        unsigned ? { key: 'unsigned', name: '낸 사람 모름', amount } : personLine(by, amount),
      ),
    },
    {
      title: '사람별로 모은 돈',
      testId: 'stats-graph-savers',
      total: saved.total,
      lines: saved.people.map(({ by, amount }) => personLine(by, amount)),
    },
  ].filter((graph) => graph.lines.length > 0);

  const noSpending =
    spent.placed.columns.length + spent.unplaced.cards.length + spent.direct.lines.length === 0;

  return (
    <section data-testid="view-stats" aria-labelledby="view-stats-title" className="shrink-0">
      <header className={PAGE_HEADER_CLASS}>
        <h1 id="view-stats-title" className={PAGE_TITLE_CLASS}>
          통계
        </h1>
        <div className={PAGE_ACTIONS_CLASS}>
          {isDesktop ? null : <PatchNotesButton />}
          {isDesktop ? null : <SyncStatusChip variant="dot" />}
        </div>
        <p data-testid="stats-trip-title" className={`${PAGE_SUBTITLE_CLASS} flex`}>
          <span className="min-w-0 truncate">{trip.title}</span>
          {startDate && today < startDate ? (
            <span className="shrink-0 whitespace-pre tabular-nums">
              {` · D-${diffDaysIso(today, startDate)}`}
            </span>
          ) : null}
        </p>
      </header>

      {stats.stage === 'empty' ? (
        <div className="px-4 pb-24 lg:pb-8">
          <div
            data-testid="stats-empty"
            className="flex flex-col items-center gap-3 rounded-lg bg-surface px-6 py-12 text-center shadow-raise"
          >
            <span className="grid h-12 w-12 place-items-center rounded-md bg-inverse text-surface">
              <Icon name="chart" size={24} />
            </span>
            <p className="text-title text-ink">모은 돈과 쓴 돈을 한눈에 봐요</p>
            <p className="max-w-[22rem] text-label font-normal text-ink-muted">
              카드에 적은 지출은 저절로 모여요.
              <br />
              여기에 적은 것은 일행 모두에게 보여요.
            </p>
            <div className="mt-2 flex w-full max-w-[22rem] flex-col gap-2 sm:flex-row sm:justify-center">
              {(
                [
                  ['save', '모은 돈 적기', PRIMARY_BUTTON_CLASS],
                  ['spend', '쓴 돈 적기', SECONDARY_BUTTON_CLASS],
                  ['exchange', '환전 적기', SECONDARY_BUTTON_CLASS],
                ] as const
              ).map(([kind, text, recipe]) => (
                <button
                  key={kind}
                  type="button"
                  data-testid={`stats-empty-${kind}`}
                  onClick={add(kind)}
                  className={recipe}
                >
                  {text}
                </button>
              ))}
            </div>
          </div>
        </div>
      ) : (
        // 아주 넓은 화면에서는 폭을 묶는다 — 이름과 금액이 너무 멀어지면 줄을 놓친다.
        <div className="grid max-w-screen-2xl grid-cols-1 items-start gap-4 px-4 pb-24 md:grid-cols-2 lg:pb-8">
          <div className="grid min-w-0 gap-4">
            <Summary
              stats={stats}
              currency={trip.currency}
              ahead={ahead}
              onAddSaved={add('save')}
            />

            {graphs.length > 0 ? (
              <Section title="그래프" testId="stats-graph">
                {graphs.map((graph) => (
                  <Graph key={graph.testId} {...graph} money={money} />
                ))}
              </Section>
            ) : null}

            <Section
              title="모은 돈"
              testId="stats-saved"
              onAdd={add('save')}
              addTestId="stats-add-save"
              empty={
                saved.lines.length === 0 && saved.separate === 0 && '한 번 넣은 돈이나 매월 모으는 돈을 적어요.'
              }
            >
              {saved.lines.map(savedRow)}
              {saved.separate > 0 ? (
                <MoneyRow
                  data-testid="stats-separate"
                  data-amount={saved.separate}
                  title="따로 있던 외화"
                  amount={money(saved.separate)}
                  note={['환전해 둔 돈에 적은 값이에요']}
                />
              ) : null}
            </Section>
          </div>

          <div className="grid min-w-0 gap-4">
            <Section
              title="쓴 돈"
              testId="stats-spent"
              onAdd={add('spend')}
              addTestId="stats-add-spend"
              empty={noSpending && '카드에 적은 지출은 저절로 모여요. 카드가 없는 지출만 여기에 적어요.'}
            >
              {spent.placed.columns.length > 0 ? (
                <div>
                  <MoneyRow
                    data-testid="stats-placed"
                    data-amount={spent.placed.total}
                    title="일정에 넣은 카드"
                    amount={money(spent.placed.total)}
                    note={['결산과 같아요']}
                    heading
                  />
                  {spent.placed.columns.map(({ columnId, column, spent: paid, cards }) => (
                    <div key={columnId}>
                      <MoneyRow
                        data-testid="stats-column-row"
                        data-column-id={columnId}
                        data-amount={paid}
                        title={column?.name ?? '지워진 카테고리'}
                        amount={money(paid)}
                        sign={<EmojiIcon emoji={column?.icon ?? '📌'} color={column?.color} />}
                        open={isOpen(columnId)}
                        onClick={toggle(columnId)}
                      />
                      {isOpen(columnId) ? cards.map((line) => cardRow(line, false)) : null}
                    </div>
                  ))}
                </div>
              ) : null}
              {spent.unplaced.cards.length > 0 ? (
                <div>
                  <MoneyRow
                    data-testid="stats-unplaced"
                    data-amount={spent.unplaced.total}
                    title={`보드에만 있는 카드 ${spent.unplaced.cards.length}장`}
                    amount={money(spent.unplaced.total)}
                    heading
                    open={isOpen('unplaced')}
                    onClick={toggle('unplaced')}
                  />
                  {isOpen('unplaced') ? spent.unplaced.cards.map((line) => cardRow(line, true)) : null}
                </div>
              ) : null}
              {spent.direct.lines.length > 0 ? (
                <div>
                  <MoneyRow
                    data-testid="stats-direct"
                    data-amount={spent.direct.total}
                    title="직접 적은 지출"
                    amount={money(spent.direct.total)}
                    heading
                  />
                  {spent.direct.lines.map(directRow)}
                </div>
              ) : null}
              {spent.split && spent.total > 0 ? (
                <p
                  data-testid="stats-split"
                  className="flex flex-wrap gap-x-4 gap-y-1 px-4 py-3 text-micro font-normal text-ink-muted"
                >
                  {(
                    [
                      ['출발 전에 적은 돈', spent.split.before],
                      ['그 뒤에 적은 돈', spent.split.after],
                    ] as const
                  ).map(([name, amount]) => (
                    <span key={name} className="whitespace-nowrap">
                      {name} <span className="font-semibold tabular-nums text-ink">{money(amount)}</span>
                    </span>
                  ))}
                </p>
              ) : null}
            </Section>

            <Section
              title="앞으로 낼 돈"
              testId="stats-upcoming"
              empty={upcoming.cards.length === 0 && '일정에 넣은 카드 가운데 예산만 적은 것이 여기에 모여요.'}
            >
              <div>
                <MoneyRow
                  data-testid="stats-upcoming-toggle"
                  data-amount={upcoming.total}
                  title={`예산만 적은 카드 ${upcoming.cards.length}장`}
                  amount={money(upcoming.total)}
                  heading
                  open={isOpen('upcoming')}
                  onClick={toggle('upcoming')}
                />
                {isOpen('upcoming') ? upcoming.cards.map((line) => cardRow(line, true)) : null}
              </div>
            </Section>

            <Section
              title="환전해 둔 돈"
              testId="stats-exchange"
              onAdd={add('exchange')}
              addTestId="stats-add-exchange"
              empty={exchange.lines.length === 0 && exchange.cards.length === 0 && '미리 바꿔 둔 외화를 적어요.'}
            >
              {exchange.lines.map(exchangeRow)}
              {exchange.totals.length > 0 ? (
                <MoneyRow
                  data-testid="stats-exchange-total"
                  title="합계"
                  amount={currenciesText(exchange.totals)}
                  heading
                />
              ) : null}
              {exchange.cards.length > 0 ? (
                <div data-testid="stats-exchange-cards">
                  <p className="px-4 pt-3 text-label font-normal text-ink-muted">
                    이 카드의 지출은 쓴 돈으로 세고 있어요. 환전한 돈이라면 여기에 적고 카드의 지출은
                    지워 주세요.
                  </p>
                  {exchange.cards.map((line) => cardRow(line, true))}
                </div>
              ) : null}
            </Section>
          </div>
        </div>
      )}

      {dialog ? (
        <FundSheet
          trip={trip}
          kind={dialog.kind}
          entry={dialog.entry}
          today={today}
          startDate={startDate}
          onClose={() => setDialog(null)}
        />
      ) : null}
    </section>
  );
}
