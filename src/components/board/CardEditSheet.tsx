import { useMemo, useRef, useState } from 'react';
import {
  USER_GENRE_EMOJI,
  USER_GENRE_LABEL,
  USER_GOURMET_GENRES,
  userGenreOf,
  type UserGourmetGenre,
} from '../../gourmet/userGenres';
import { tripPages } from '../../draw/pages';
import { useWorkspaceStore } from '../../stores/workspaceStore';
import type { Card, GeoPoint, Id } from '../../types/models';
import { formatLatLng } from '../../utils/geo';
import { MAX_AMOUNT, formatBudget, isValidBudget } from '../../utils/money';
import { DURATION_PRESETS, formatDuration } from '../../utils/time';
import { normalizeUrl } from '../../utils/url';
import LocationPreview from '../map/LocationPreview';
import PinPicker from '../map/PinPicker';
import PlaceSearch from '../map/PlaceSearch';
import CardLedger, { numberOrUndefined, type LedgerHandle, type LocalMoney } from '../common/CardLedger';
import CardPhotoStrip from '../common/CardPhotoStrip';
import Icon from '../common/Icon';
import Sheet from '../common/Sheet';
import { useSubmitLock } from '../common/useSubmitLock';
import {
  CHIP_BUTTON,
  CHIP_BUTTON_DANGER,
  CHIP_SELECTED,
  DANGER_TEXT_BUTTON_CLASS,
  INPUT_CLASS,
  LABEL_CLASS,
  PRIMARY_BUTTON_CLASS,
  SECONDARY_BUTTON_CLASS,
  SECTION_TITLE_CLASS,
  TEXTAREA_CLASS,
} from '../common/formStyles';

export interface CardFormValues {
  title: string;
  memo?: string;
  url?: string;
  /** `undefined` takes the card off the map — the store clears the field. */
  location?: GeoPoint;
  budget?: number;
  defaultDurationMin?: number;
  /**
   * 맛집 카드의 장르 (M49) — 맛집 칸에서만 고를 수 있고, 해제하면 `undefined`다.
   *
   * 맛집 칸이 아닌 카드는 이 값을 **손대지 않는다**: 시트가 열 때 읽은 값을 그대로
   * 다시 실어, 카드를 다른 칸으로 옮겼다가 편집했다고 이름표가 지워지지 않는다.
   */
  gourmetGenre?: string;
  /**
   * 붙여 둔 드로우 페이지 (M52b) — 해제하면 `undefined`.
   *
   * 장르와 달리 「이 칸에서만 보인다」가 없다: 어떤 카드든 스케치 한 장을 달 수
   * 있고, 그래서 조건 없이 늘 그 줄이 선다.
   */
  drawPageId?: Id;
}

/**
 * Which location layer is open on top of the sheet, if any.
 *
 * `preview` is the odd one out: it is the only one that cannot change the
 * card's location (M35). It is here rather than beside it because all three
 * open over the same sheet and only one of them may be up at a time.
 */
type Picker = 'search' | 'pin' | 'preview' | null;

interface CardEditSheetProps extends LocalMoney {
  /** Absent → create mode. */
  card?: Card;
  /** Shown in the header so the user knows which category they are in. */
  columnName: string;
  /**
   * The category's colour token and emoji (M35).
   *
   * Only 「위치 확인」 uses them, and only to draw its one pin the way the 지도
   * tab draws it. Absent → a neutral pin; nothing else in the sheet changes.
   */
  columnColor?: string;
  columnIcon?: string;
  /**
   * 이 카드가 **맛집 칸**에 있는가 (M49) — 장르 픽커가 서는 유일한 조건.
   *
   * 조건을 칸에 두는 이유는 그 줄이 모든 카드에 필요한 줄이 아니기 때문이다:
   * 「환전하기」 카드에 🍣 초밥 칩 여덟 개가 서 있으면 그건 기능이 아니라 소음이다.
   */
  gourmet?: boolean;
  /** Trip currency, used by the 지출 기록 section. Defaults to `KRW`. */
  currency?: string;
  /** 이 카드가 속한 여행 (M52b) — 드로우 페이지 픽커가 고를 목록의 범위. */
  tripId?: Id;
  /** The trip's 목적지 (M12) — where 지도에서 선택 opens for an unplaced card. */
  tripDestination?: GeoPoint;
  /** Timeline entries this card already has; shown next to 시간표에 추가. */
  scheduledCount?: number;
  /** `changed`는 연 뒤에 **이 사람이 고친** 칸들만 — 고치기에는 이것만 쓴다. */
  onSubmit: (values: CardFormValues, changed: Partial<CardFormValues>) => void;
  /**
   * Opens the schedule sheet. This is the dependable way onto the timeline on
   * touch devices, where the desktop rail-to-grid drag is not available.
   */
  onSchedule?: () => void;
  onDelete?: () => void;
  onClose: () => void;
}

/**
 * Create / edit a board card. Mounted only while open.
 *
 * The form is three blocks rather than eight equally-spaced fields (M9 §4.3):
 * 기본 (what it is) · 계획 (what it will cost you) · 기록 (what it did). The
 * 소요 시간 control is **one** chip row: a preset, 직접 입력, or 없음 — never a
 * chip and a number field showing the same value twice.
 */
export default function CardEditSheet({
  card,
  columnName,
  columnColor = 'slate',
  columnIcon = '📍',
  gourmet = false,
  currency = 'KRW',
  tripId,
  tripDestination,
  localCurrency,
  fxRate,
  scheduledCount = 0,
  onSubmit,
  onSchedule,
  onDelete,
  onClose,
}: CardEditSheetProps) {
  const [title, setTitle] = useState(card?.title ?? '');
  const [memo, setMemo] = useState(card?.memo ?? '');
  const [url, setUrl] = useState(card?.url ?? '');
  const [budget, setBudget] = useState(card?.budget != null ? String(card.budget) : '');
  const [duration, setDuration] = useState<number | undefined>(card?.defaultDurationMin);
  const [location, setLocation] = useState<GeoPoint | undefined>(card?.location);
  /**
   * 고른 장르 (M49). 모르는 값(옛 기기·다음 판이 뺀 갈래)은 「없음」으로 읽는다.
   */
  const [genre, setGenre] = useState<UserGourmetGenre | null>(() =>
    userGenreOf(card?.gourmetGenre),
  );
  /** 붙여 둔 드로우 페이지 (M52b). */
  const [drawPageId, setDrawPageId] = useState<Id | undefined>(card?.drawPageId);
  const [drawPickerOpen, setDrawPickerOpen] = useState(false);
  const [picker, setPicker] = useState<Picker>(null);
  /** 직접 입력 is open when the stored value is not one of the presets. */
  const [customOpen, setCustomOpen] = useState(
    () => duration !== undefined && !DURATION_PRESETS.includes(duration),
  );

  /**
   * 이 여행의 페이지들 (M52b). 시트가 스토어를 직접 보는 이유는 `CardPhotoStrip`이
   * 그러는 이유와 같다 — 목록은 부모가 아니라 **데이터**가 답할 질문이고, 프롭
   * 하나를 더 꿰면 보드 화면이 드로우를 알아야 한다.
   */
  const workspace = useWorkspaceStore((s) => s.workspace);
  const addDrawPage = useWorkspaceStore((s) => s.addDrawPage);
  const drawPages = useMemo(() => tripPages(workspace, tripId), [workspace, tripId]);
  const linkedPage = drawPageId ? drawPages.find((option) => option.id === drawPageId) : undefined;

  const parsedBudget = numberOrUndefined(budget);
  /** A 예산 may be 0 but never negative, and never a slipped extra digit (B18). */
  const budgetOk = isValidBudget(parsedBudget);
  const budgetProblem = budget.trim() !== '' && !budgetOk;
  const canSubmit = title.trim().length > 0 && budgetOk;
  const presetActive = duration !== undefined && DURATION_PRESETS.includes(duration);

  const once = useSubmitLock();

  const values: CardFormValues = {
    title: title.trim(),
    memo: memo.trim() || undefined,
    // `tabelog.com/tokyo` becomes an absolute link here, once, on the way in
    // — never at render time, where every reader would have to repeat it.
    url: normalizeUrl(url),
    location,
    budget: parsedBudget,
    defaultDurationMin: duration,
    // 맛집 칸이 아니면 화면에 픽커가 없었으므로 고칠 자격도 없다.
    gourmetGenre: gourmet ? (genre ?? undefined) : card?.gourmetGenre,
    drawPageId,
  };
  /**
   * 연 순간의 값. 시트를 열어 둔 사이 동행이 같은 카드의 예산을 고칠 수 있다. 화면의
   * 값을 통째로 저장하면 내가 건드리지도 않은 칸까지 옛 값으로 되돌려 놓는다.
   */
  const [opened] = useState(values);
  const changed = Object.fromEntries(
    Object.entries(values).filter(([key, value]) => value !== opened[key as keyof CardFormValues]),
  ) as Partial<CardFormValues>;

  const ledger = useRef<LedgerHandle | null>(null);

  const submit = () => {
    if (!canSubmit) return;
    // 더블클릭이 카드를 두 장 만들지 않게 (M50) — 부모가 닫아 줄 때까지 버튼은
    // 아직 화면에 있다.
    once(() => {
      ledger.current?.flush();
      onSubmit(values, changed);
    });
  };

  return (
    <Sheet
      title={card ? '카드 수정' : `새 카드 · ${columnName}`}
      onClose={onClose}
      draft={Object.keys(changed).length > 0}
      testId="card-form"
      footer={
        <div className="flex items-center justify-between gap-2">
          {card && onDelete ? (
            <button
              type="button"
              data-testid="card-delete"
              onClick={onDelete}
              className={DANGER_TEXT_BUTTON_CLASS}
            >
              삭제
            </button>
          ) : null}
          <button
            type="button"
            onClick={submit}
            disabled={!canSubmit}
            data-testid="card-submit"
            className={`flex-1 ${PRIMARY_BUTTON_CLASS}`}
          >
            {card ? '저장' : '추가'}
          </button>
        </div>
      }
    >
      <form
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
        className="space-y-6"
      >
        <section className="space-y-4">
          <h3 className={SECTION_TITLE_CLASS}>기본</h3>

          <div>
            <label className={LABEL_CLASS} htmlFor="card-title">
              제목
            </label>
            <input
              id="card-title"
              data-testid="card-title-input"
              value={title}
              autoFocus
              onChange={(event) => setTitle(event.target.value)}
              placeholder="예) 츠텐카쿠 전망대"
              className={INPUT_CLASS}
            />
          </div>

          <div>
            <label className={LABEL_CLASS} htmlFor="card-memo">
              메모
            </label>
            <textarea
              id="card-memo"
              data-testid="card-memo-input"
              value={memo}
              rows={3}
              onChange={(event) => setMemo(event.target.value)}
              placeholder="기억해 둘 것"
              className={TEXTAREA_CLASS}
            />
          </div>

          {/* 드로우 페이지 (M52b) — 「기본」에 사는 이유는 이것이 계획이 아니라
              **이 카드가 무엇인가**의 일부이기 때문이다: 스케치 한 장이 곧
              「여기 어때」의 본문인 카드가 있다.

              픽커가 목록을 그 자리에서 펼치는 이유는 고를 것이 대개 두세 개이고,
              시트 위에 시트를 또 얹으면 폰에서 돌아올 길이 두 겹이 되기 때문이다
              (위치 검색은 지도가 필요해서 층을 하나 쓴다 — 여기는 아니다). */}
          <div>
            <span className={LABEL_CLASS}>드로우 페이지</span>
            <p
              data-testid="card-draw-name"
              data-page-id={drawPageId ?? ''}
              className={`mt-2 break-words rounded-md bg-sunken px-3 py-2 text-label font-normal ${
                linkedPage ? 'text-ink' : 'text-ink-faint'
              }`}
            >
              {linkedPage ? linkedPage.title : drawPageId ? '없는 페이지' : '없음'}
            </p>
            <div className="mt-2 flex flex-wrap gap-2">
              <button
                type="button"
                data-testid="card-draw-pick"
                aria-expanded={drawPickerOpen}
                onClick={() => setDrawPickerOpen((open) => !open)}
                className={CHIP_BUTTON}
              >
                <Icon name="palette" size={16} />
                페이지 고르기
              </button>
              {tripId ? (
                <button
                  type="button"
                  data-testid="card-draw-new"
                  onClick={() => {
                    // 여기서 페이지가 **바로** 만들어진다(저장을 기다리지 않는다).
                    // 사진 한 장이 그런 것과 같은 이유다: 사람이 「만들어 연결」을
                    // 누른 순간 그 페이지는 이미 있는 것으로 보이고, 시트를 닫아도
                    // 그리러 갈 자리가 남아 있어야 한다.
                    const id = addDrawPage(tripId, title.trim());
                    if (id) {
                      setDrawPageId(id);
                      setDrawPickerOpen(false);
                    }
                  }}
                  className={CHIP_BUTTON}
                >
                  <Icon name="plus" size={16} />
                  새 페이지 만들어 연결
                </button>
              ) : null}
              {drawPageId ? (
                <button
                  type="button"
                  data-testid="card-draw-clear"
                  onClick={() => {
                    setDrawPageId(undefined);
                    setDrawPickerOpen(false);
                  }}
                  className={CHIP_BUTTON_DANGER}
                >
                  <Icon name="close" size={16} />
                  해제
                </button>
              ) : null}
            </div>

            {drawPickerOpen ? (
              <div data-testid="card-draw-picker" className="mt-2 flex flex-wrap gap-2">
                {drawPages.length === 0 ? (
                  <p className="text-micro font-normal text-ink-faint">
                    이 여행에는 아직 페이지가 없어요.
                  </p>
                ) : (
                  drawPages.map((option) => (
                    <button
                      key={option.id}
                      type="button"
                      data-testid="card-draw-option"
                      data-page-id={option.id}
                      aria-pressed={option.id === drawPageId}
                      onClick={() => {
                        setDrawPageId(option.id);
                        setDrawPickerOpen(false);
                      }}
                      className={option.id === drawPageId ? CHIP_SELECTED : CHIP_BUTTON}
                    >
                      {option.title}
                    </button>
                  ))
                )}
              </div>
            ) : null}
          </div>

          <div>
            <label className={LABEL_CLASS} htmlFor="card-url">
              링크
            </label>
            <input
              id="card-url"
              data-testid="card-url-input"
              value={url}
              inputMode="url"
              onChange={(event) => setUrl(event.target.value)}
              placeholder="https://"
              className={INPUT_CLASS}
            />
          </div>
        </section>

        <section className="space-y-4">
          <h3 className={SECTION_TITLE_CLASS}>계획</h3>

          <div>
            <label className={LABEL_CLASS} htmlFor="card-budget">
              예산
            </label>
            <input
              id="card-budget"
              data-testid="card-budget-input"
              value={budget}
              inputMode="numeric"
              aria-invalid={budgetProblem}
              onChange={(event) => setBudget(event.target.value)}
              placeholder="예) 15000"
              className={`${INPUT_CLASS} ${
                budgetProblem ? 'border-danger focus:border-danger' : ''
              }`}
            />
            {budgetProblem ? (
              <p
                data-testid="card-budget-error"
                className="mt-2 text-micro font-normal text-danger"
              >
                예산은 0 이상 {formatBudget(MAX_AMOUNT, currency)} 이하여야 해요.
              </p>
            ) : null}
          </div>

          <div>
            <span className={LABEL_CLASS}>예상 소요 시간</span>
            <div className="mt-2 flex flex-wrap gap-2">
              {/* 「없음」 leads the row: it is the value the field starts at and
                  the one way back to it, so it reads as the zero of the scale
                  rather than as a sixth preset (M9 §4.3-2). */}
              <button
                type="button"
                data-testid="duration-clear"
                onClick={() => {
                  setCustomOpen(false);
                  setDuration(undefined);
                }}
                className={CHIP_BUTTON}
              >
                <Icon name="close" size={16} />
                없음
              </button>
              {DURATION_PRESETS.map((preset) => {
                const active = duration === preset;
                return (
                  <button
                    key={preset}
                    type="button"
                    data-testid={`duration-chip-${preset}`}
                    aria-pressed={active}
                    onClick={() => {
                      setCustomOpen(false);
                      setDuration(active ? undefined : preset);
                    }}
                    className={active ? CHIP_SELECTED : CHIP_BUTTON}
                  >
                    {formatDuration(preset)}
                  </button>
                );
              })}
              <button
                type="button"
                data-testid="duration-custom-toggle"
                aria-expanded={customOpen}
                // 「직접 입력」을 켜면 프리셋 선택을 놓는다 (M50, 헌터A #7).
                //
                // 입력칸은 `customOpen && !presetActive`일 때만 서므로, 프리셋
                // 칩이 눌린 상태에서 이 버튼을 누르면 버튼만 선택된 것처럼
                // 보이고 **칸은 나타나지 않았다** — 「직접 입력」이라 적힌 것을
                // 눌렀는데 입력할 곳이 없는 화면. 값을 비워 프리셋을 풀어 주면
                // 칸이 곧바로 뜨고, 사람이 원한 것도 바로 그것이다.
                onClick={() => {
                  if (!customOpen && presetActive) setDuration(undefined);
                  setCustomOpen(!customOpen);
                }}
                className={customOpen ? CHIP_SELECTED : CHIP_BUTTON}
              >
                직접 입력
              </button>
            </div>

            {/* Folded away while a preset is doing the talking — one value must
                never be on screen twice (M9 §4.3-1). */}
            {customOpen && !presetActive ? (
              <input
                data-testid="card-duration-custom"
                aria-label="직접 입력 (분)"
                value={duration ?? ''}
                inputMode="numeric"
                onChange={(event) => {
                  const value = numberOrUndefined(event.target.value);
                  setDuration(value != null && value >= 0 ? Math.round(value) : undefined);
                }}
                placeholder="직접 입력 (분)"
                className={INPUT_CLASS}
              />
            ) : null}
          </div>

          {/* 장르 (M49) — 맛집 칸의 카드에만. 이모지 칩 여덟 개 한 줄이고, 고른
              칩을 다시 누르면 해제된다(「없음」 버튼을 따로 두지 않는 이유는 그
              해제가 이미 같은 손가락 자리에 있기 때문이다 — 소요 시간의 「없음」은
              프리셋이 다섯이라 되돌아갈 자리가 필요했던 경우다).

              계획 블록에 사는 이유: 이 값은 「무엇인가」가 아니라 「이 여행에서
              어떻게 볼 것인가」다 — 지도에서 켜고 끄는 이름표이지 카드의 제목이
              아니다. */}
          {gourmet ? (
            <div>
              <span className={LABEL_CLASS}>장르</span>
              <div data-testid="card-genre-row" className="mt-2 flex flex-wrap gap-2">
                {USER_GOURMET_GENRES.map((option) => {
                  const active = genre === option;
                  return (
                    <button
                      key={option}
                      type="button"
                      data-testid="card-genre-chip"
                      data-genre={option}
                      data-active={active}
                      aria-pressed={active}
                      onClick={() => setGenre(active ? null : option)}
                      className={active ? CHIP_SELECTED : CHIP_BUTTON}
                    >
                      <span aria-hidden="true">{USER_GENRE_EMOJI[option]}</span>
                      {USER_GENRE_LABEL[option]}
                    </button>
                  );
                })}
              </div>
            </div>
          ) : null}

          <div>
            <span className={LABEL_CLASS}>위치</span>
            <p
              data-testid="card-location-address"
              data-has-location={Boolean(location)}
              data-lat={location?.lat}
              data-lng={location?.lng}
              className={`mt-2 break-words rounded-md bg-sunken px-3 py-2 text-label font-normal ${
                location ? 'text-ink' : 'text-ink-faint'
              }`}
            >
              {location ? (location.address ?? formatLatLng(location.lat, location.lng)) : '없음'}
            </p>
            <div className="mt-2 flex flex-wrap gap-2">
              <button
                type="button"
                data-testid="card-location-search"
                onClick={() => setPicker('search')}
                className={CHIP_BUTTON}
              >
                <Icon name="search" size={16} />
                검색
              </button>
              <button
                type="button"
                data-testid="card-location-pin"
                onClick={() => setPicker('pin')}
                className={CHIP_BUTTON}
              >
                <Icon name="pin" size={16} />
                지도에서 선택
              </button>
              {/* 「정말 여기인가」를 카드 안에서 (M35). 위치가 있을 때만 뜬다 —
                  없는 자리를 보여 줄 수는 없다. */}
              {location ? (
                <button
                  type="button"
                  data-testid="location-preview-open"
                  onClick={() => setPicker('preview')}
                  className={CHIP_BUTTON}
                >
                  <Icon name="map" size={16} />
                  위치 확인
                </button>
              ) : null}
              {location ? (
                <button
                  type="button"
                  data-testid="card-location-clear"
                  onClick={() => setLocation(undefined)}
                  className={CHIP_BUTTON_DANGER}
                >
                  <Icon name="close" size={16} />
                  제거
                </button>
              ) : null}
            </div>
          </div>

          {/* An action, not a field — so it looks like one. */}
          {card && onSchedule ? (
            <div className="pt-2">
              <button
                type="button"
                data-testid="card-schedule"
                onClick={onSchedule}
                className={`${SECONDARY_BUTTON_CLASS} w-full`}
              >
                <Icon name="calendar" size={16} />
                시간표에 추가
                {scheduledCount > 0 ? (
                  <span className="rounded-full bg-sunken px-2 text-micro tabular-nums text-ink-muted">
                    {scheduledCount}
                  </span>
                ) : null}
              </button>
            </div>
          ) : null}
        </section>

        <button type="submit" className="hidden" aria-hidden="true" tabIndex={-1} />
      </form>

      {/* 기록 — what the card actually turned into. Photos lead it: they are
          the one part of the block that is worth looking at rather than
          reading, and the ledger below is unchanged either way. Only in edit
          mode; a card that does not exist yet has nowhere to hang bytes. */}
      {card ? (
        <div className="mt-6 border-t border-line pt-6">
          <CardPhotoStrip cardId={card.id} />
        </div>
      ) : null}

      {card ? (
        <CardLedger
          ref={ledger}
          card={card}
          currency={currency}
          localCurrency={localCurrency}
          fxRate={fxRate}
        />
      ) : (
        <p
          data-testid="card-ledger-hint"
          className="mt-6 border-t border-line pt-6 text-label font-normal text-ink-faint"
        >
          사진·지출·코멘트는 저장 후 기록할 수 있어요.
        </p>
      )}

      {picker === 'search' ? (
        <PlaceSearch
          initialQuery={title.trim()}
          // 여행의 목적지는 AI 검색이 「글리코상」을 어느 도시에서 찾을지 아는
          // 유일한 단서다 (M28). OSM 경로는 이 값을 쓰지 않는다.
          destination={tripDestination?.address}
          // 구글 Places는 주소가 아니라 좌표로 기울인다 (M44) — 같은 목적지의
          // 다른 얼굴이라, 두 엔진이 서로의 형식을 배울 필요가 없다.
          bias={tripDestination}
          onPick={setLocation}
          onClose={() => setPicker(null)}
        />
      ) : null}

      {/* 읽기 전용이라 `onPick`이 없다 — 이 층은 카드를 바꾸지 못한다. */}
      {picker === 'preview' && location ? (
        <LocationPreview
          point={location}
          color={columnColor}
          icon={columnIcon}
          cardId={card?.id ?? 'new-card'}
          columnId={card?.columnId ?? 'new-column'}
          onClose={() => setPicker(null)}
        />
      ) : null}

      {picker === 'pin' ? (
        <PinPicker
          initial={location}
          fallback={tripDestination}
          onPick={(point) => {
            setLocation(point);
            setPicker(null);
          }}
          onClose={() => setPicker(null)}
        />
      ) : null}
    </Sheet>
  );
}
