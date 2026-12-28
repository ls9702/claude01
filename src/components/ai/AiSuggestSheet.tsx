import { useMemo, useState } from 'react';
import { callAi } from '../../ai/aiClient';
import {
  SUGGEST_SCHEMA,
  SUGGEST_SYSTEM,
  buildSuggestPrompt,
  parseSuggestions,
  type AiSuggestion,
} from '../../ai/prompts';
import { useProfileDefs } from '../../profile/profile';
import { useWorkspaceStore } from '../../stores/workspaceStore';
import type { BoardColumn, Id } from '../../types/models';
import Icon from '../common/Icon';
import Sheet from '../common/Sheet';
import {
  LABEL_CLASS,
  PRIMARY_BUTTON_CLASS,
  SECONDARY_BUTTON_CLASS,
  TEXTAREA_CLASS,
} from '../common/formStyles';
import SuggestionRow, { matchColumn } from './SuggestionRow';

const errorText = (err: unknown): string =>
  err instanceof Error ? err.message : '알 수 없는 오류예요';

/**
 * 「AI 추천」 — a wish in, board cards out (M11).
 *
 * The suggestions live in component state and nowhere else. They are not
 * persisted, not synced and not remembered across an open/close: the data model
 * is frozen at M0's six maps, and a suggestion the user did not press 추가 on
 * is not data — it is a thing the model said once.
 */
export default function AiSuggestSheet({ tripId, onClose }: { tripId: Id; onClose: () => void }) {
  const workspace = useWorkspaceStore((s) => s.workspace);
  const addCard = useWorkspaceStore((s) => s.addCard);

  const people = useProfileDefs().length;
  const [wish, setWish] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [suggestions, setSuggestions] = useState<AiSuggestion[] | null>(null);
  /** Indices already pressed. A second press must not make a second card. */
  const [added, setAdded] = useState<Set<number>>(new Set());

  const columns = useMemo(
    () =>
      (workspace.trips[tripId]?.columnOrder ?? [])
        .map((columnId) => workspace.columns[columnId])
        .filter((column): column is BoardColumn => Boolean(column)),
    [workspace.trips, workspace.columns, tripId],
  );

  const run = async (): Promise<void> => {
    setBusy(true);
    setError(null);
    try {
      const result = await callAi('suggest', {
        prompt: buildSuggestPrompt(workspace, tripId, wish, people),
        system: SUGGEST_SYSTEM,
        schema: SUGGEST_SCHEMA,
      });
      const rows = parseSuggestions(result.json);
      setSuggestions(rows);
      setAdded(new Set());
      if (rows.length === 0) setError('추천을 받지 못했어요. 다시 시도해 주세요.');
    } catch (err) {
      setSuggestions(null);
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  /** Puts one suggestion on the board. Returns whether it actually landed. */
  const addOne = (suggestion: AiSuggestion, index: number): boolean => {
    if (added.has(index)) return false;
    const column = matchColumn(columns, suggestion.columnName);
    if (!column) {
      setError('보드에 칸이 없어요. 먼저 칸을 만들어 주세요.');
      return false;
    }

    const id = addCard(tripId, column.id, {
      title: suggestion.title,
      memo: suggestion.memo,
      defaultDurationMin: suggestion.durationMin,
      budget: suggestion.budget,
    });
    if (!id) return false;

    setAdded((current) => new Set(current).add(index));
    return true;
  };

  const addAll = (): void => {
    if (!suggestions) return;
    // One pass, one `setAdded` — adding nine cards should not re-render nine
    // times, and `addCard` already batches into one workspace revision each.
    const landed = new Set(added);
    suggestions.forEach((suggestion, index) => {
      if (landed.has(index)) return;
      const column = matchColumn(columns, suggestion.columnName);
      if (!column) return;
      const id = addCard(tripId, column.id, {
        title: suggestion.title,
        memo: suggestion.memo,
        defaultDurationMin: suggestion.durationMin,
        budget: suggestion.budget,
      });
      if (id) landed.add(index);
    });
    setAdded(landed);
  };

  const currency = workspace.trips[tripId]?.currency ?? 'KRW';
  const allAdded = suggestions !== null && suggestions.every((_, index) => added.has(index));

  return (
    <Sheet
      title="AI 추천"
      testId="ai-suggest"
      onClose={onClose}
      footer={
        <div className="flex items-center gap-2">
          {suggestions && suggestions.length > 0 ? (
            <button
              type="button"
              data-testid="ai-suggest-add-all"
              onClick={addAll}
              disabled={allAdded}
              className={SECONDARY_BUTTON_CLASS}
            >
              모두 추가
            </button>
          ) : null}
          <button
            type="button"
            data-testid="ai-suggest-run"
            onClick={() => void run()}
            disabled={busy}
            className={`${PRIMARY_BUTTON_CLASS} ml-auto flex-1 sm:flex-none sm:min-w-28`}
          >
            {busy ? '생각하는 중…' : suggestions ? '다시 추천' : '추천받기'}
          </button>
        </div>
      }
    >
      <div className="space-y-4">
        <div>
          <label className={LABEL_CLASS} htmlFor="ai-suggest-wish">
            어떤 걸 좋아하세요?
          </label>
          <textarea
            id="ai-suggest-wish"
            data-testid="ai-suggest-wish"
            rows={3}
            value={wish}
            onChange={(event) => setWish(event.target.value)}
            placeholder="예: 라멘과 건담을 좋아해요, 아이와 함께"
            className={TEXTAREA_CLASS}
          />
        </div>

        {error ? (
          <p
            data-testid="ai-suggest-error"
            className="flex items-center gap-2 text-label text-danger"
          >
            <Icon name="alert" size={16} />
            {error}
          </p>
        ) : null}

        {busy ? (
          <p data-testid="ai-suggest-busy" className="text-label text-ink-muted">
            AI가 아이디어를 고르고 있어요…
          </p>
        ) : null}

        {suggestions && suggestions.length > 0 ? (
          <ul className="space-y-2">
            {suggestions.map((suggestion, index) => {
              return (
                <SuggestionRow
                  key={`${suggestion.title}-${index}`}
                  suggestion={suggestion}
                  index={index}
                  column={matchColumn(columns, suggestion.columnName)}
                  currency={currency}
                  added={added.has(index)}
                  onAdd={() => addOne(suggestion, index)}
                />
              );
            })}
          </ul>
        ) : null}

        <p className="text-micro font-normal text-ink-muted">
          AI 제안은 참고용이에요. 영업시간과 가격은 직접 확인해 주세요.
        </p>
      </div>
    </Sheet>
  );
}
