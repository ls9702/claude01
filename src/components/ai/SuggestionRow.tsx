import type { AiSuggestion } from '../../ai/prompts';
import type { BoardColumn } from '../../types/models';
import { formatBudget } from '../../utils/money';
import { formatDuration } from '../../utils/time';
import Icon, { EmojiIcon } from '../common/Icon';
import {
  BTN_SIZE_SM,
  CARD_SURFACE_CLASS,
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
 */
export function matchColumn(
  columns: BoardColumn[],
  columnName: string,
): BoardColumn | undefined {
  if (columns.length === 0) return undefined;
  const wanted = columnName.trim();
  if (!wanted) return columns[0];

  const exact = columns.find((column) => column.name.trim() === wanted);
  if (exact) return exact;

  const loose = columns.find(
    (column) => column.name.includes(wanted) || wanted.includes(column.name),
  );
  return loose ?? columns[0];
}

/** AI가 내민 카드 한 장 — 「AI 추천」과 대화가 같은 줄을 쓴다 (M58). */
export default function SuggestionRow({
  suggestion,
  index,
  column,
  currency,
  added,
  onAdd,
}: {
  suggestion: AiSuggestion;
  index: number;
  column: BoardColumn | undefined;
  currency: string;
  added: boolean;
  onAdd: () => void;
}) {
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
                {formatBudget(suggestion.budget, currency)}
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
          {added ? '추가됨' : '보드에 추가'}
        </button>
      </div>
    </li>
  );
}
