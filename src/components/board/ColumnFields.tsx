import { COLORS, COLOR_TOKENS, type ColorToken } from '../../utils/colors';
import { EmojiIcon } from '../common/Icon';
import { INPUT_CLASS, LABEL_CLASS } from '../common/formStyles';

/**
 * 아이콘 여덟, 색 여덟 — 네 칸 두 줄 아니면 여덟 칸 한 줄이다. 되는대로 접히게 두면
 * 하나만 다음 줄로 떨어진다. 이 폼은 시트에도 보드 칸에도 서므로 화면이 아니라 제
 * 폭을 묻는다.
 */
const PRESET_GRID = 'mt-2 grid w-fit grid-cols-4 gap-2 @md:grid-cols-8';

/** Emojis offered as one-tap category icons. */
export const ICON_PRESETS = ['📌', '🚗', '🍽️', '🏨', '🎡', '🛍️', '☕', '🎁'] as const;

export interface ColumnFieldsProps {
  name: string;
  onNameChange: (name: string) => void;
  icon: string;
  onIconChange: (icon: string) => void;
  color: ColorToken;
  onColorChange: (color: ColorToken) => void;
  /** Prefix so two mounted forms never collide on input ids. */
  idPrefix: string;
  autoFocus?: boolean;
}

/** Name + emoji + palette picker, shared by the inline adder and the editor. */
export default function ColumnFields({
  name,
  onNameChange,
  icon,
  onIconChange,
  color,
  onColorChange,
  idPrefix,
  autoFocus = false,
}: ColumnFieldsProps) {
  return (
    <div className="@container space-y-4">
      <div>
        <label className={LABEL_CLASS} htmlFor={`${idPrefix}-name`}>
          카테고리 이름
        </label>
        <input
          id={`${idPrefix}-name`}
          data-testid="column-name-input"
          value={name}
          autoFocus={autoFocus}
          onChange={(event) => onNameChange(event.target.value)}
          placeholder="예) 쇼핑"
          className={INPUT_CLASS}
        />
      </div>

      <div>
        <span className={LABEL_CLASS}>아이콘</span>
        <div className={PRESET_GRID}>
          {ICON_PRESETS.map((preset) => (
            <button
              key={preset}
              type="button"
              aria-label={`아이콘 ${preset}`}
              aria-pressed={icon === preset}
              data-testid={`column-icon-${preset}`}
              onClick={() => onIconChange(preset)}
              style={{ fontSize: 16, lineHeight: 1 }}
              className={[
                'grid h-11 w-11 place-items-center rounded-md transition-colors duration-[140ms] ease-quick lg:h-9 lg:w-9',
                icon === preset
                  ? 'bg-surface ring-2 ring-inset ring-ink'
                  : 'bg-sunken hover:bg-line',
              ].join(' ')}
            >
              <EmojiIcon
                emoji={preset}
                color={icon === preset ? color : undefined}
                className="scale-125 bg-transparent text-ink"
              />
            </button>
          ))}
        </div>
      </div>

      <div>
        <span className={LABEL_CLASS}>색상</span>
        <div className={PRESET_GRID}>
          {COLOR_TOKENS.map((token) => (
            <button
              key={token}
              type="button"
              aria-label={`색상 ${COLORS[token].label}`}
              aria-pressed={color === token}
              data-testid={`column-color-${token}`}
              onClick={() => onColorChange(token)}
              className={[
                'h-11 w-11 rounded-full transition-transform duration-[140ms] ease-quick lg:h-9 lg:w-9',
                COLORS[token].dot,
                // 고른 표시는 원 **안쪽**에 그린다 — 밖으로 두르면 첫 칸이 줄 밖으로 나간다.
                color === token
                  ? 'border-2 border-ink shadow-[inset_0_0_0_2px_var(--color-surface)]'
                  : 'hover:scale-105',
              ].join(' ')}
            />
          ))}
        </div>
      </div>
    </div>
  );
}
