import { useMemo, useState } from 'react';
import { useGoogleMapsKey } from '../../map/gmapsKey';
import { engineToStore, sheetEngine } from '../../map/sheetEngine';
import { useWorkspaceStore } from '../../stores/workspaceStore';
import { useUndoStore, UNDO_DESTRUCTIVE_MS } from '../../stores/undoStore';
import type { FlightLeg, Id, MapEngine, Sheet as SheetModel } from '../../types/models';
import {
  FLIGHT_CARD_PREFIX,
  MAX_SHEET_DAYS,
  formatSheetPlan,
  planSheetDays,
  type SheetFlightOpts,
} from '../../utils/flights';
import ConfirmDialog from '../common/ConfirmDialog';
import Icon from '../common/Icon';
import Sheet from '../common/Sheet';
import { useSubmitLock } from '../common/useSubmitLock';
import {
  INPUT_CLASS,
  LABEL_CLASS,
  PRIMARY_BUTTON_CLASS,
  SECTION_TITLE_CLASS,
  SQUARE_BUTTON_CLASS,
  withoutMarginTop,
} from '../common/formStyles';

/** Checkbox that borrows the app's ink instead of the browser's blue (§4.5-1). */
const CHECKBOX_CLASS =
  'h-5 w-5 shrink-0 rounded-xs border border-line-strong bg-surface accent-ink ' +
  'focus-visible:ring-2 focus-visible:ring-line';

/** How the sheet's length is decided. */
type WizardMode = 'flight' | 'days';

/** One leg's form state — every field a string, as the inputs hand them over. */
interface LegForm {
  date: string;
  depTime: string;
  arrTime: string;
  arrNextDay: boolean;
  flightNo: string;
  from: string;
  to: string;
}

const emptyLeg = (): LegForm => ({
  date: '',
  depTime: '',
  arrTime: '',
  arrNextDay: false,
  flightNo: '',
  from: '',
  to: '',
});

const legFormOf = (leg: FlightLeg | undefined): LegForm =>
  leg
    ? {
        date: leg.date,
        depTime: leg.depTime,
        arrTime: leg.arrTime,
        arrNextDay: Boolean(leg.arrNextDay),
        flightNo: leg.flightNo ?? '',
        from: leg.from ?? '',
        to: leg.to ?? '',
      }
    : emptyLeg();

/** A form leg becomes a real one only once date + both times are filled in. */
function toLeg(form: LegForm): FlightLeg | undefined {
  if (!form.date || !form.depTime || !form.arrTime) return undefined;
  const optional = {
    ...(form.flightNo.trim() ? { flightNo: form.flightNo.trim() } : {}),
    ...(form.from.trim() ? { from: form.from.trim() } : {}),
    ...(form.to.trim() ? { to: form.to.trim() } : {}),
  };
  return {
    date: form.date,
    depTime: form.depTime,
    arrTime: form.arrTime,
    ...(form.arrNextDay ? { arrNextDay: true } : {}),
    ...optional,
  };
}

interface LegFieldsProps {
  legend: string;
  /** Prefix for this leg's test ids: `wizard-out` / `wizard-in`. */
  testId: string;
  value: LegForm;
  onChange: (next: LegForm) => void;
}

/** 날짜 · 출발/도착 시각 · +1일 · 편명/공항 for one leg. */
function LegFields({ legend, testId, value, onChange }: LegFieldsProps) {
  const patch = (part: Partial<LegForm>) => onChange({ ...value, ...part });

  return (
    <fieldset
      data-testid={`${testId}-fields`}
      className="rounded-lg border border-line bg-transparent p-4"
    >
      <legend className={`px-1 ${SECTION_TITLE_CLASS}`}>{legend}</legend>

      <div className="space-y-4">
        <div>
          <label className={LABEL_CLASS} htmlFor={`${testId}-date`}>
            날짜
          </label>
          <input
            id={`${testId}-date`}
            data-testid={`${testId}-date`}
            type="date"
            value={value.date}
            onChange={(event) => patch({ date: event.target.value })}
            className={INPUT_CLASS}
          />
        </div>

        <div className="grid grid-cols-2 gap-2">
          <div>
            <label className={LABEL_CLASS} htmlFor={`${testId}-dep`}>
              출발
            </label>
            <input
              id={`${testId}-dep`}
              data-testid={`${testId}-dep`}
              type="time"
              value={value.depTime}
              onChange={(event) => patch({ depTime: event.target.value })}
              className={INPUT_CLASS}
            />
          </div>
          <div>
            <label className={LABEL_CLASS} htmlFor={`${testId}-arr`}>
              도착
            </label>
            <input
              id={`${testId}-arr`}
              data-testid={`${testId}-arr`}
              type="time"
              value={value.arrTime}
              onChange={(event) => patch({ arrTime: event.target.value })}
              className={INPUT_CLASS}
            />
          </div>
        </div>

        <label className="flex items-center gap-2 text-label text-ink-muted">
          <input
            data-testid={`${testId}-next`}
            type="checkbox"
            checked={value.arrNextDay}
            onChange={(event) => patch({ arrNextDay: event.target.checked })}
            className={CHECKBOX_CLASS}
          />
          다음 날 도착 (+1일)
        </label>

        {/* Labelled, because `aria-label` alone tells you nothing once the
            three boxes are full of three-letter codes (M9 §4.5-2). At 390px
            the pair sits on one row and 편명 takes the full width below. */}
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
          <div>
            <span className="block text-micro font-normal text-ink-faint">출발지</span>
            <input
              data-testid={`${testId}-from`}
              aria-label={`${legend} 출발지`}
              value={value.from}
              onChange={(event) => patch({ from: event.target.value })}
              placeholder="ICN"
              className={`${withoutMarginTop(INPUT_CLASS)} mt-1`}
            />
          </div>
          <div>
            <span className="block text-micro font-normal text-ink-faint">도착지</span>
            <input
              data-testid={`${testId}-to`}
              aria-label={`${legend} 도착지`}
              value={value.to}
              onChange={(event) => patch({ to: event.target.value })}
              placeholder="KIX"
              className={`${withoutMarginTop(INPUT_CLASS)} mt-1`}
            />
          </div>
          <div className="col-span-2 sm:col-span-1">
            <span className="block text-micro font-normal text-ink-faint">편명</span>
            <input
              data-testid={`${testId}-no`}
              aria-label={`${legend} 편명`}
              value={value.flightNo}
              onChange={(event) => patch({ flightNo: event.target.value })}
              placeholder="OZ112"
              className={`${withoutMarginTop(INPUT_CLASS)} mt-1`}
            />
          </div>
        </div>
      </div>
    </fieldset>
  );
}

interface DayStepperProps {
  value: number;
  onChange: (next: number) => void;
}

/** ±1일 stepper — the 일수 mode's only input. */
function DayStepper({ value, onChange }: DayStepperProps) {
  const step = (delta: number) =>
    onChange(Math.min(Math.max(value + delta, 1), MAX_SHEET_DAYS));

  return (
    <div>
      <span className={LABEL_CLASS}>일수</span>
      <div className="mt-2 flex items-center gap-2">
        <button
          type="button"
          data-testid="wizard-days-minus"
          aria-label="일수 줄이기"
          onClick={() => step(-1)}
          className={SQUARE_BUTTON_CLASS}
        >
          <Icon name="minus" size={16} />
        </button>
        <output
          data-testid="wizard-days-value"
          className="h-11 flex-1 rounded-md bg-sunken py-3 text-center text-body font-semibold tabular-nums text-ink lg:h-9 lg:py-2"
        >
          {value}일
        </output>
        <button
          type="button"
          data-testid="wizard-days-plus"
          aria-label="일수 늘리기"
          onClick={() => step(1)}
          className={SQUARE_BUTTON_CLASS}
        >
          <Icon name="plus" size={16} />
        </button>
      </div>
    </div>
  );
}

interface EngineChoiceProps {
  value: MapEngine;
  onChange: (next: MapEngine) => void;
}

/**
 * 이 시트의 지도를 무엇으로 그릴지 (M41) — 구글 키가 있는 기기에서만 나타난다.
 *
 * **조용해야 하는 줄**이다. 새 시트를 만드는 사람이 실제로 묻는 것은 「며칠짜리
 * 일정인가」이고, 지도 엔진은 그 다음 순서의 취향이다. 그래서 폼의 맨 아래,
 * 미리보기 바로 위에 앉고 기본값은 앱의 기본인 구글이다.
 */
function EngineChoice({ value, onChange }: EngineChoiceProps) {
  return (
    <div>
      <span className={LABEL_CLASS}>지도</span>
      <div
        data-testid="wizard-engine"
        data-engine={value}
        className="mt-2 inline-flex w-full rounded-md bg-sunken p-1"
      >
        {(
          [
            ['google', '구글 지도', 'wizard-engine-google'],
            ['osm', 'OSM 지도', 'wizard-engine-osm'],
          ] as const
        ).map(([choice, label, testId]) => (
          <button
            key={choice}
            type="button"
            data-testid={testId}
            aria-pressed={value === choice}
            onClick={() => onChange(choice)}
            className={[
              'flex h-9 flex-1 items-center justify-center gap-1 rounded-md text-label',
              'transition-colors duration-[140ms] ease-quick',
              value === choice ? 'bg-surface text-ink shadow-raise' : 'text-ink-muted',
            ].join(' ')}
          >
            {label}
          </button>
        ))}
      </div>
      <p className="mt-2 text-micro font-normal text-ink-faint">
        이 시트의 지도만 바뀌어요. 카드와 위치는 그대로예요.
      </p>
    </div>
  );
}

interface SheetWizardProps {
  tripId: Id;
  /** Editing an existing sheet (항공편 수정) instead of creating a new one. */
  sheet?: SheetModel;
  /**
   * Create mode only: an **empty** sheet to pour the result into instead of
   * creating a sibling (B17). The auto-seeded 일정 1 is the usual candidate —
   * a shell with no days and no flights is not something worth keeping beside
   * the plan the user just described.
   */
  fillSheet?: SheetModel;
  /** Suggested name for a new sheet — `일정 2`, `일정 3`, … */
  suggestedName?: string;
  onClose: () => void;
  /** Fired with the created / edited sheet id, so the view can activate it. */
  onDone?: (sheetId: Id) => void;
}

/**
 * 새 시트 마법사: one form that builds a sheet either from its flights or from
 * a plain day count.
 *
 * Deliberately step-*lite* — a single scrollable form with a live preview line
 * rather than a multi-page wizard, because every field is optional except the
 * outbound date and its two times.
 *
 * In edit mode the same form re-plans an existing sheet through
 * `updateSheetFlights`, which shifts the days it keeps and drops the ones that
 * fall outside the new range.
 */
export default function SheetWizard({
  tripId,
  sheet,
  fillSheet,
  suggestedName,
  onClose,
  onDone,
}: SheetWizardProps) {
  const createSheetFromFlights = useWorkspaceStore((s) => s.createSheetFromFlights);
  const updateSheet = useWorkspaceStore((s) => s.updateSheet);
  const updateSheetFlights = useWorkspaceStore((s) => s.updateSheetFlights);
  const workspace = useWorkspaceStore((s) => s.workspace);

  const editing = Boolean(sheet);

  const [name, setName] = useState(sheet?.name ?? suggestedName ?? '새 일정');
  const [mode, setMode] = useState<WizardMode>(sheet && !sheet.outboundFlight ? 'days' : 'flight');
  const [outbound, setOutbound] = useState<LegForm>(legFormOf(sheet?.outboundFlight));
  const [hasInbound, setHasInbound] = useState(sheet ? Boolean(sheet.inboundFlight) : true);
  const [inbound, setInbound] = useState<LegForm>(legFormOf(sheet?.inboundFlight));
  const [dayCount, setDayCount] = useState(
    sheet && sheet.dayOrder.length > 0 ? sheet.dayOrder.length : 3,
  );
  /** 지도 엔진 (M41) — 키가 있는 기기에서만 고를 수 있고, 기본은 구글. */
  const googleKey = useGoogleMapsKey();
  // 채울 빈 시트에 고른 OSM이 적혀 있으면 그 선택에서 시작한다.
  const [engine, setEngine] = useState<MapEngine>(() => sheetEngine(fillSheet));
  // 수정 mode에서는 묻지 않는다: 이 폼이 고쳐 주는 것은 항공편과 기간이고,
  // 이미 있는 시트의 지도를 바꾸는 길은 ⋯ 메뉴의 「복제」다.
  const showEngine = Boolean(googleKey) && !editing;

  const opts = useMemo<SheetFlightOpts>(() => {
    if (mode === 'days') return { dayCount };
    const out = toLeg(outbound);
    const back = hasInbound ? toLeg(inbound) : undefined;
    return {
      ...(out ? { outbound: out } : {}),
      ...(back ? { inbound: back } : {}),
      // A one-way sheet has no end date, so the 일수 answers "how long?".
      ...(back ? {} : { dayCount }),
    };
  }, [mode, dayCount, outbound, hasInbound, inbound]);

  const plan = useMemo(() => planSheetDays(opts), [opts]);
  const preview = formatSheetPlan(plan);
  const canSubmit = mode === 'days' ? dayCount >= 1 : Boolean(opts.outbound);

  /**
   * 이 저장이 **지울** 일자와 그 위의 배치를 미리 센다 (M50, 헌터A #4).
   *
   * `updateSheetFlights`는 새 기간 밖으로 밀려난 일자를 배치째 지운다. 3일짜리
   * 시트를 2일로 줄이면 3일차에 올려 둔 일정이 말없이 사라졌고, 토스트도 확인도
   * 없었다 — 되돌릴 방법도 없었다.
   *
   * ✈️ 카드는 세지 않는다: 그것들은 마법사가 만들고 마법사가 다시 만드는
   * 소유물이라, 「없어진다」고 말하면 거짓말이 된다.
   */
  const losing = useMemo(() => {
    const target = sheet ?? fillSheet;
    if (!target || plan.count <= 0) return null;
    const existing = target.dayOrder.filter((dayId) => workspace.days[dayId]);
    const dropped = existing.slice(plan.count);
    if (dropped.length === 0) return null;

    const droppedIds = new Set(dropped);
    const entries = Object.values(workspace.entries).filter((entry) => {
      if (!droppedIds.has(entry.dayId)) return false;
      const card = workspace.cards[entry.cardId];
      return !card?.title.startsWith(FLIGHT_CARD_PREFIX);
    }).length;

    return entries > 0 ? { days: dropped.length, entries } : null;
  }, [sheet, fillSheet, plan.count, workspace]);

  const [confirming, setConfirming] = useState(false);

  // 두 번 눌러 시트가 둘 만들어지지 않게 (M50).
  const once = useSubmitLock();

  const apply = () =>
    once(() => {
      // 수정 mode, or create-into-an-empty-shell (B17): both re-plan a sheet that
      // already exists, and `updateSheetFlights` is exactly that operation.
      // 고른 지도는 시트가 생긴 **뒤에** 한 줄로 적는다 (M41). 만들기 경로가 둘
      // (빈 껍데기 채우기 · 새로 만들기)이라, 두 생성 함수에 각각 인자를 다는
      // 것보다 결과 id 하나에 같은 패치를 얹는 편이 갈래가 하나 적다.
      // 값이 달라질 때만 적는다: 기본(구글)인 새 시트에는 적을 것이 없고, OSM이던
      // 빈 껍데기를 구글로 채우면 그 표시를 걷어내야 한다.
      const stampEngine = (sheetId: Id) => {
        if (showEngine && engine !== sheetEngine(fillSheet)) {
          updateSheet(sheetId, { mapEngine: engineToStore(engine) });
        }
      };

      // 지워지는 배치가 있으면 저장 **직전**의 워크스페이스를 붙잡아 둔다.
      // `workspaceStore`는 제자리에서 고치지 않으므로 이 참조 하나가 곧 완전한
      // 되돌리기다 — `deleteWithUndo`가 쓰는 바로 그 방법 (`undoDelete.ts`).
      const snapshot = losing ? useWorkspaceStore.getState().workspace : null;

      const target = sheet ?? fillSheet;
      if (target) {
        updateSheet(target.id, { name: name.trim() || target.name });
        updateSheetFlights(target.id, opts);
        stampEngine(target.id);
        onDone?.(target.id);
      } else {
        const created = createSheetFromFlights(tripId, name, opts);
        if (created) {
          stampEngine(created.sheetId);
          onDone?.(created.sheetId);
        }
      }

      if (snapshot && losing) {
        useUndoStore
          .getState()
          .offer(
            `일자 ${losing.days}개 삭제됨 · 배치 ${losing.entries}개`,
            () => useWorkspaceStore.getState().replaceWorkspace(snapshot),
            UNDO_DESTRUCTIVE_MS,
          );
      }
      onClose();
    });

  const submit = () => {
    if (!canSubmit) return;
    // 사라질 것이 있으면 먼저 묻는다. 「저장」이 곧 「지우기」이기도 하다는 사실은
    // 눌러 보고 알 일이 아니다.
    if (losing) {
      setConfirming(true);
      return;
    }
    apply();
  };

  return (
    <Sheet
      title={editing ? '시트 수정' : '새 시트'}
      onClose={onClose}
      draft={false}
      testId="sheet-wizard"
      footer={
        <div className="space-y-3">
          {/* The answer this whole form is computing, in the footer where it
              cannot scroll away — and, unlike the sticky bar it replaces, where
              it cannot sit on top of the fields either (M9 §4.5-5). */}
          <p
            data-testid="wizard-preview"
            data-day-count={plan.count}
            className="text-center text-title text-ink"
          >
            {preview || '날짜를 채우면 일정 기간이 보여요'}
          </p>
          <button
            type="button"
            data-testid="wizard-submit"
            onClick={submit}
            disabled={!canSubmit}
            className={`w-full ${PRIMARY_BUTTON_CLASS}`}
          >
            {editing ? '이대로 수정' : '이대로 만들기'}
          </button>
        </div>
      }
    >
      <div className="space-y-6">
        <div>
          <label className={LABEL_CLASS} htmlFor="wizard-name">
            시트 이름
          </label>
          <input
            id="wizard-name"
            data-testid="wizard-name-input"
            value={name}
            onChange={(event) => setName(event.target.value)}
            placeholder="예: 본 일정"
            className={INPUT_CLASS}
          />
        </div>

        {/* A segmented control, not two primaries. Black fill belongs to the
            one primary button in the footer (M9 §4.5-4). */}
        <div data-testid="wizard-mode" className="inline-flex w-full rounded-md bg-sunken p-1">
          {(
            [
              ['flight', '항공편', 'route'],
              ['days', '일수', 'calendar'],
            ] as const
          ).map(([value, label, icon]) => (
            <button
              key={value}
              type="button"
              data-testid={`wizard-mode-${value}`}
              aria-pressed={mode === value}
              onClick={() => setMode(value)}
              className={[
                'flex h-9 flex-1 items-center justify-center gap-1 rounded-md text-label',
                'transition-colors duration-[140ms] ease-quick',
                mode === value ? 'bg-surface text-ink shadow-raise' : 'text-ink-muted',
              ].join(' ')}
            >
              <Icon name={icon} size={16} />
              {label}
            </button>
          ))}
        </div>

        {mode === 'flight' ? (
          <>
            <LegFields
              legend="출발편"
              testId="wizard-out"
              value={outbound}
              onChange={setOutbound}
            />

            <label className="flex items-center gap-2 text-label text-ink-muted">
              <input
                data-testid="wizard-inbound-toggle"
                type="checkbox"
                checked={hasInbound}
                onChange={(event) => setHasInbound(event.target.checked)}
                className={CHECKBOX_CLASS}
              />
              귀국편도 입력할래요
            </label>

            {hasInbound ? (
              <LegFields
                legend="귀국편"
                testId="wizard-in"
                value={inbound}
                onChange={setInbound}
              />
            ) : (
              <DayStepper value={dayCount} onChange={setDayCount} />
            )}
          </>
        ) : (
          <DayStepper value={dayCount} onChange={setDayCount} />
        )}

        {showEngine ? <EngineChoice value={engine} onChange={setEngine} /> : null}

        {editing ? (
          <p className="text-micro font-normal text-ink-faint">
            기간이 짧아지면 범위 밖 일자와 그 일정은 삭제되고, 카드는 다시 미배치로 돌아가요.
          </p>
        ) : null}
      </div>

      {/* 사라질 배치가 있을 때만 (M50) — 빈 일자를 줄이는 일은 물어볼 것이 없다. */}
      {confirming && losing ? (
        <ConfirmDialog
          title="일정이 삭제돼요"
          description={`배치 ${losing.entries}개가 있는 일자 ${losing.days}개가 삭제됩니다. 카드는 보드에 그대로 남아요.`}
          confirmLabel="저장"
          testId="wizard-shrink-confirm"
          onConfirm={() => {
            setConfirming(false);
            apply();
          }}
          onCancel={() => setConfirming(false)}
        />
      ) : null}
    </Sheet>
  );
}
