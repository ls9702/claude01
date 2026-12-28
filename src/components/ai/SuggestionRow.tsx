import type { AiSuggestion } from '../../ai/prompts';
import { spotToAdd, useCardPlaces } from '../../stores/cardPlaces';
import { useWorkspaceStore } from '../../stores/workspaceStore';
import type { BoardColumn, Card } from '../../types/models';
import { formatBudget } from '../../utils/money';
import { formatDuration } from '../../utils/time';
import Icon, { EmojiIcon } from '../common/Icon';
import {
  BTN_SIZE_SM,
  CARD_SURFACE_CLASS,
  CHIP_MONEY,
  CHIP_NEUTRAL,
  SECONDARY_BUTTON_CLASS,
  withBtnSize,
} from '../common/formStyles';

/** The button on a suggestion row, at chip height — a row is not a form. */
const ROW_BUTTON_CLASS = withBtnSize(SECONDARY_BUTTON_CLASS, BTN_SIZE_SM);

/**
 * Which column a suggestion lands in.
 *
 * The model was *told* to pick one of the board's own column names and usually
 * does, but "식사 (점심)" and "먹거리" both happen. Exact match first, then a
 * loose contains either way, then the first column — a card in the wrong column
 * is a two-second drag, a card that failed to be added is a dead end.
 *
 * 띄어쓰기는 보지 않는다: 「할 일」 칸을 「할일」로 적어 오는 일이 흔하다 (M66).
 */
export function matchColumn(
  columns: BoardColumn[],
  columnName: string,
): BoardColumn | undefined {
  if (columns.length === 0) return undefined;
  const plain = (name: string): string => name.replace(/\s+/g, '');
  const wanted = plain(columnName);
  if (!wanted) return columns[0];

  const exact = columns.find((column) => plain(column.name) === wanted);
  if (exact) return exact;

  const loose = columns.find((column) => {
    const name = plain(column.name);
    return name.includes(wanted) || wanted.includes(name);
  });
  return loose ?? columns[0];
}

/**
 * 위치 한 줄 (M67) — 담기 전에는 AI가 적은 주소, 담은 뒤에는 지도가 찾은 주소.
 *
 * 고른 사람이 없는 위치라, 무엇이 들어갔는지 그 자리에서 읽을 수 있어야 한다.
 */
function PlaceLine({ suggestion, card }: { suggestion: AiSuggestion; card: Card | undefined }) {
  const lookup = useCardPlaces((s) => (card ? s.lookups[card.id] : undefined));
  const [state, text] = card?.location
    ? ['set', card.location.address ?? suggestion.address ?? suggestion.place]
    : lookup === 'finding'
      ? ['finding', '지도에서 위치를 찾고 있어요…']
      : lookup === 'missed'
        ? ['missed', '지도에서 찾지 못했어요. 카드를 열어 위치를 검색해 주세요.']
        : ['proposed', suggestion.address ?? suggestion.place];
  if (!text) return null;
  return (
    <p
      data-testid="ai-suggestion-place"
      data-state={state}
      className="mt-1 flex items-start gap-1 text-label font-normal text-ink-muted"
    >
      <Icon name="pin" size={16} className="mt-px shrink-0" />
      <span className="min-w-0 break-words">{text}</span>
    </p>
  );
}

/** AI가 내민 카드 한 장 — 「AI 추천」과 대화가 같은 줄을 쓴다 (M58). */
export default function SuggestionRow({
  suggestion,
  index,
  column,
  card,
  currency,
  recorded = true,
  onAdd,
}: {
  suggestion: AiSuggestion;
  index: number;
  column: BoardColumn | undefined;
  /** 이 제안이 이미 보드에 있으면 그 카드. */
  card: Card | undefined;
  currency: string;
  /** 제안에 적힌 낸 돈이 카드에 이미 있는가. */
  recorded?: boolean;
  onAdd: () => void;
}) {
  const finding = useCardPlaces((s) => card !== undefined && s.lookups[card.id] === 'finding');
  const unplaced = useWorkspaceStore(
    (s) => !finding && spotToAdd(s.workspace, suggestion, card?.columnId, card) !== null,
  );
  const added = card !== undefined && recorded && !unplaced;
  const action = !card ? '보드에 추가' : !recorded ? '지출 기록' : '위치 넣기';
  const placed = column?.todo !== true;

  return (
    <li
      data-testid="ai-suggestion"
      data-index={index}
      className={`${CARD_SURFACE_CLASS} p-3`}
    >
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1">
          <p className="text-body font-semibold text-ink">{suggestion.title}</p>
          {suggestion.memo ? (
            <p className="mt-1 text-label font-normal text-ink-muted">{suggestion.memo}</p>
          ) : null}
          {placed ? <PlaceLine suggestion={suggestion} card={card} /> : null}
          <div className="mt-2 flex flex-wrap items-center gap-1">
            {column ? (
              <span data-testid="ai-suggestion-column" className={CHIP_NEUTRAL}>
                <EmojiIcon emoji={column.icon} color={column.color} />
                {column.name}
              </span>
            ) : null}
            {suggestion.durationMin ? (
              <span className={CHIP_NEUTRAL}>
                <Icon name="clock" size={16} />
                {formatDuration(suggestion.durationMin)}
              </span>
            ) : null}
            {suggestion.budget ? (
              <span className={CHIP_NEUTRAL}>
                <Icon name="wallet" size={16} />
                예산 {formatBudget(suggestion.budget, currency)}
              </span>
            ) : null}
            {suggestion.paid ? (
              <span data-testid="ai-suggestion-paid" className={CHIP_MONEY}>
                <Icon name="receipt" size={16} />
                낸 돈 {formatBudget(suggestion.paid, currency)}
              </span>
            ) : null}
          </div>
        </div>
        <button
          type="button"
          data-testid="ai-suggestion-add"
          data-index={index}
          data-added={added ? 'true' : 'false'}
          onClick={onAdd}
          disabled={added || !column}
          className={ROW_BUTTON_CLASS}
        >
          {added ? '추가됨' : action}
        </button>
      </div>
    </li>
  );
}
