import { useMemo, useState } from 'react';
import { format } from 'date-fns';
import { useIsDesktop } from '../../hooks/useMediaQuery';
import { useUiStore } from '../../stores/uiStore';
import { deleteWithUndo } from '../../stores/undoDelete';
import { useWorkspaceStore, type TripPatch } from '../../stores/workspaceStore';
import type { Id, Trip } from '../../types/models';
import { todayIso } from '../../timeline/today';
import { diffDaysIso, formatShortDate, isIsoDate } from '../../utils/flights';
import { formatLatLng, shortPlace } from '../../utils/geo';
import ConfirmDialog from '../common/ConfirmDialog';
import Icon from '../common/Icon';
import PatchNotesButton from '../common/PatchNotesButton';
import PhotoArchiveButton from '../common/PhotoArchiveButton';
import SyncStatusChip from '../common/SyncStatusChip';
import {
  PAGE_ACTIONS_CLASS,
  PAGE_HEADER_CLASS,
  PAGE_SUBTITLE_CLASS,
  PAGE_TITLE_CLASS,
  PRIMARY_BUTTON_CLASS,
  SECONDARY_BUTTON_CLASS,
} from '../common/formStyles';
import TripFormDialog, { type TripFormValues } from './TripFormDialog';
import TripRecapSheet from './TripRecapSheet';

type Dialog =
  | { kind: 'create' }
  | { kind: 'edit'; trip: Trip }
  | { kind: 'delete'; trip: Trip }
  | { kind: 'recap'; trip: Trip }
  | null;

/**
 * 결산 / 수정 / 삭제 on a trip card.
 *
 * The visual disc stays 36px so three of them fit in a card's corner, but the
 * `::before` blows the *hit* area out to 44px — the finger target the phone
 * needs, without the padding the eye would have to look past (M9 §4.1-6).
 */
const TRIP_ICON_BUTTON =
  "-m-1 relative grid h-9 w-9 place-items-center rounded-full p-1 text-ink-faint " +
  "transition-colors duration-[140ms] ease-quick " +
  "before:absolute before:-inset-1 before:content-['']";

/** Trip list — the 여행 tab. Entry point to every board. */
export default function TripListView() {
  const workspace = useWorkspaceStore((s) => s.workspace);
  const addTrip = useWorkspaceStore((s) => s.addTrip);
  const updateTrip = useWorkspaceStore((s) => s.updateTrip);
  const deleteTrip = useWorkspaceStore((s) => s.deleteTrip);
  const setTab = useUiStore((s) => s.setTab);
  const setActiveTrip = useUiStore((s) => s.setActiveTrip);
  const focusCard = useUiStore((s) => s.focusCard);
  const activeTripId = useUiStore((s) => s.activeTripId);

  const [dialog, setDialog] = useState<Dialog>(null);
  const isDesktop = useIsDesktop();

  const trips = useMemo(
    () => Object.values(workspace.trips).sort((a, b) => b.createdAt - a.createdAt),
    [workspace.trips],
  );

  /** tripId → how many columns / cards it holds, for the summary line. */
  const counts = useMemo(() => {
    const acc: Record<string, { columns: number; cards: number }> = {};
    for (const trip of Object.values(workspace.trips)) acc[trip.id] = { columns: 0, cards: 0 };
    for (const column of Object.values(workspace.columns)) {
      const entry = acc[column.tripId];
      if (entry) entry.columns += 1;
    }
    for (const card of Object.values(workspace.cards)) {
      const entry = acc[card.tripId];
      if (entry) entry.cards += 1;
    }
    return acc;
  }, [workspace.trips, workspace.columns, workspace.cards]);

  /**
   * tripId → `5월 3일 ~ 5월 7일 · 5일간` (or `D-7` before it starts).
   *
   * Read straight off the dates the trip's days already carry, in exactly the
   * shape 결산 shows — a traveller wants to know *when*, and only then how much
   * of the board is filled in.
   */
  const periods = useMemo(() => {
    const byTrip: Record<Id, string[]> = {};
    for (const day of Object.values(workspace.days)) {
      if (isIsoDate(day.date)) (byTrip[day.tripId] ??= []).push(day.date);
    }
    const today = todayIso(new Date());
    const out: Record<Id, string> = {};
    for (const [tripId, dates] of Object.entries(byTrip)) {
      if (dates.length === 0) continue;
      dates.sort();
      const start = dates[0];
      const end = dates[dates.length - 1];
      const span = diffDaysIso(start, end) + 1;
      const untilStart = diffDaysIso(today, start);
      const range =
        start === end
          ? formatShortDate(start)
          : `${formatShortDate(start)} ~ ${formatShortDate(end)}`;
      out[tripId] = `${range} · ${untilStart > 0 ? `D-${untilStart}` : `${span}일간`}`;
    }
    return out;
  }, [workspace.days]);

  const openBoard = (tripId: string) => {
    setActiveTrip(tripId);
    setTab('board');
  };

  const submitDialog = (values: TripFormValues) => {
    if (dialog?.kind === 'edit') {
      updateTrip(dialog.trip.id, values);
    } else {
      const id = addTrip(values.title, values.currency);
      // `addTrip` only knows the two required fields; the 현지 통화 pair (M7b)
      // and the 목적지 (M12) are optional, so they arrive as a patch right after.
      const extras: TripPatch = {};
      if (values.localCurrency && values.fxRate) {
        extras.localCurrency = values.localCurrency;
        extras.fxRate = values.fxRate;
      }
      if (values.destination) extras.destination = values.destination;
      if (Object.keys(extras).length > 0) updateTrip(id, extras);
      setActiveTrip(id);
    }
    setDialog(null);
  };

  /** 결산's Top 5 → the 보드 tab, with that card's editor already open. */
  const openCardOnBoard = (tripId: string, cardId: string) => {
    setDialog(null);
    setActiveTrip(tripId);
    focusCard(cardId);
    setTab('board');
  };

  const openStats = (tripId: string) => {
    setDialog(null);
    setActiveTrip(tripId);
    setTab('stats');
  };

  const confirmDelete = () => {
    if (dialog?.kind !== 'delete') return;
    const { id, title } = dialog.trip;
    deleteWithUndo('trip', title, () => deleteTrip(id));
    if (activeTripId === id) setActiveTrip(undefined);
    setDialog(null);
  };

  const hasTrips = trips.length > 0;

  return (
    <section
      data-testid="view-trips"
      aria-labelledby="view-trips-title"
      className="shrink-0 pb-8"
    >
      <header className={PAGE_HEADER_CLASS}>
        <h1 id="view-trips-title" className={PAGE_TITLE_CLASS}>
          여행
        </h1>
        <p className={PAGE_SUBTITLE_CLASS}>
          {hasTrips ? `${trips.length}개의 여행` : '아직 만든 여행이 없어요'}
        </p>
        <div className={PAGE_ACTIONS_CLASS}>
          {/* 새 소식은 동기화 점과 같은 자리에 산다 (M40). 일정 탭은 그 줄이
              이미 좁아 이 버튼을 달지 않으므로, 가장 한산한 이 화면이 배지가
              언제나 닿는 곳이다. */}
          {/* 폰에서는 데스크톱 유틸 존이 없으므로 이 줄이 그 자리다 (M9 §3.5).
              여행 탭을 고른 이유는 패치노트와 같다 — 헤더가 가장 한산하다. */}
          {isDesktop ? null : <PhotoArchiveButton />}
          {isDesktop ? null : <PatchNotesButton />}
          {isDesktop ? null : <SyncStatusChip variant="dot" />}
          {/* One primary per screen: with no trips yet the card below owns it. */}
          <button
            type="button"
            data-testid="add-trip"
            onClick={() => setDialog({ kind: 'create' })}
            className={hasTrips ? PRIMARY_BUTTON_CLASS : SECONDARY_BUTTON_CLASS}
          >
            <Icon name="plus" size={16} />
            새 여행
          </button>
        </div>
      </header>

      {/* Under the h1, never over it (M9 §3.5). Desktop wears the chip in the
          top bar instead, so only one of the two ever mounts. */}

      {!hasTrips ? (
        <div
          data-testid="trips-empty"
          className="mx-4 rounded-lg bg-surface px-6 py-12 text-center shadow-raise"
        >
          {/* The card spans the page; its *contents* do not. An invitation set
              in a 1200px-wide measure reads as a banner (M9 §4.1-4). */}
          <div className="mx-auto flex max-w-[36rem] flex-col items-center gap-3">
            <span className="grid h-12 w-12 place-items-center rounded-md bg-inverse text-surface">
              <Icon name="luggage" size={24} />
            </span>
            <p className="text-title text-ink">첫 여행을 만들어보세요</p>
            <p className="mx-auto max-w-[22rem] text-label font-normal text-ink-muted">
              여행을 만들면 이동수단 · 할 일 · 식사 · 숙소 · 볼거리 카테고리가 담긴 보드가 함께
              생겨요.
            </p>
            <button
              type="button"
              data-testid="add-trip-empty"
              onClick={() => setDialog({ kind: 'create' })}
              className={`mt-2 ${PRIMARY_BUTTON_CLASS}`}
            >
              <Icon name="plus" size={16} />
              새 여행 만들기
            </button>
          </div>
        </div>
      ) : (
        // 한 줄에 몇 장이 서는지는 카드 폭(28rem)이 정한다: 그보다 좁으면 제목이
        // 잘리고 (M9 §4.1-2), 페이지 폭을 묶으면 이 탭만 왼쪽 끝이 달라진다.
        // `grid-cols-1` is not decoration: the default single `auto` track is
        // sized by its content, so one long unbreakable title widened the track
        // — and with it the page — past the viewport. `minmax(0, 1fr)` tracks
        // (what `grid-cols-*` emits) can never do that.
        <ul className="grid grid-cols-1 gap-4 px-4 sm:grid-cols-2 lg:grid-cols-[repeat(auto-fill,minmax(28rem,1fr))]">
          {trips.map((trip) => {
            const count = counts[trip.id] ?? { columns: 0, cards: 0 };
            // 언제 · 어디 — one third-rank line, joined by interpuncts, never a
            // second row of its own (M9 §4.1-3).
            const where = trip.destination
              ? shortPlace(
                  trip.destination.address ??
                    formatLatLng(trip.destination.lat, trip.destination.lng),
                )
              : '';
            const secondary =
              [periods[trip.id] ?? trip.currency, where].filter(Boolean).join(' · ');
            return (
              // `min-w-0`: a grid item's automatic minimum size is its content,
              // so without this the `truncate` on the title below never gets to
              // truncate anything (M9 §4.1-2).
              <li
                key={trip.id}
                data-testid="trip-card"
                data-trip-id={trip.id}
                className="relative min-w-0"
              >
                <button
                  type="button"
                  data-testid="trip-open"
                  onClick={() => openBoard(trip.id)}
                  className="w-full rounded-lg border border-line bg-surface px-4 py-4 pr-28 text-left shadow-raise transition-colors duration-[140ms] ease-quick hover:border-line-strong"
                >
                  <h2 className="truncate text-title text-ink">{trip.title}</h2>
                  <p
                    data-testid="trip-period"
                    data-destination={Boolean(trip.destination)}
                    className="mt-1 truncate text-label text-ink-muted"
                  >
                    {secondary}
                  </p>
                  {/* Third rank, joined by interpuncts — three grey pills were
                      three objects competing with the title (M9 §4.1-3). */}
                  <p className="mt-2 text-micro font-normal text-ink-faint">
                    카테고리 {count.columns} · 카드 {count.cards} ·{' '}
                    {format(new Date(trip.createdAt), 'yyyy.MM.dd')} 만듦
                  </p>
                </button>

                {/* 제목 줄과 같은 높이의 상자(위 테두리 1 + 여백 16) — 글자 크기가 바뀌어도
                    아이콘은 제목의 가운데에 선다. */}
                <div className="absolute right-3 top-[17px] flex h-[1lh] items-center gap-1 text-title">
                  <button
                    type="button"
                    data-testid="trip-recap-open"
                    aria-label={`${trip.title} 결산`}
                    onClick={() => setDialog({ kind: 'recap', trip })}
                    className={`${TRIP_ICON_BUTTON} hover:bg-sunken hover:text-ink`}
                  >
                    <Icon name="chart" size={16} />
                  </button>
                  <button
                    type="button"
                    data-testid="trip-edit"
                    aria-label={`${trip.title} 수정`}
                    onClick={() => setDialog({ kind: 'edit', trip })}
                    className={`${TRIP_ICON_BUTTON} hover:bg-sunken hover:text-ink`}
                  >
                    <Icon name="pencil" size={16} />
                  </button>
                  <button
                    type="button"
                    data-testid="trip-delete"
                    aria-label={`${trip.title} 삭제`}
                    onClick={() => setDialog({ kind: 'delete', trip })}
                    className={`${TRIP_ICON_BUTTON} hover:bg-danger-wash hover:text-danger`}
                  >
                    <Icon name="trash" size={16} />
                  </button>
                </div>
              </li>
            );
          })}
        </ul>
      )}

      {dialog?.kind === 'create' ? (
        <TripFormDialog onSubmit={submitDialog} onClose={() => setDialog(null)} />
      ) : null}

      {dialog?.kind === 'edit' ? (
        <TripFormDialog
          trip={dialog.trip}
          onSubmit={submitDialog}
          onClose={() => setDialog(null)}
        />
      ) : null}

      {dialog?.kind === 'recap' ? (
        <TripRecapSheet
          trip={dialog.trip}
          onOpenCard={(cardId) => openCardOnBoard(dialog.trip.id, cardId)}
          onOpenStats={() => openStats(dialog.trip.id)}
          onClose={() => setDialog(null)}
        />
      ) : null}

      {dialog?.kind === 'delete' ? (
        <ConfirmDialog
          title={`'${dialog.trip.title}' 삭제할까요?`}
          description="이 여행의 보드 카테고리와 카드, 일정까지 모두 사라져요. 삭제 직후 10초 동안은 실행 취소할 수 있어요."
          confirmLabel="삭제"
          onConfirm={confirmDelete}
          onCancel={() => setDialog(null)}
          testId="trip-delete-confirm"
        />
      ) : null}
    </section>
  );
}
