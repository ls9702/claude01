import { useState } from 'react';
import { isProfileId, profileDef, useProfileDefs } from '../../profile/profile';
import AnchoredMenu from './AnchoredMenu';
import Avatar from './Avatar';
import Icon from './Icon';
import { POPOVER_ROW_CLASS } from './formStyles';

/**
 * 「낸 사람」을 고르는 단추 (M66).
 *
 * 적은 사람과 낸 사람은 자주 다르다 — 한 사람이 정리하고 다른 사람이 결제한다.
 * 이름까지 글자로 보인다: 얼굴만 있으면 누를 수 있는 줄 모른다.
 */
export default function PayerPicker({
  value,
  onChange,
  testId,
}: {
  value: string | undefined;
  onChange: (by: string) => void;
  testId: string;
}) {
  const people = useProfileDefs();
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  // 명단에서 빠진 사람도 그가 낸 영수증에는 이름이 남는다.
  const payer = isProfileId(value) ? profileDef(value) : null;

  return (
    <>
      <button
        type="button"
        data-testid={testId}
        data-profile={payer?.id ?? ''}
        aria-haspopup="menu"
        aria-expanded={anchor !== null}
        aria-label={`낸 사람 ${payer?.label ?? '모름'}, 바꾸기`}
        onClick={(event) => setAnchor(anchor ? null : event.currentTarget)}
        className="-mx-1 inline-flex h-9 min-w-0 items-center gap-1 rounded-md px-1 text-micro text-ink-muted transition-colors duration-[140ms] ease-quick hover:bg-line hover:text-ink"
      >
        {payer ? (
          <span className="flex h-5 shrink-0 items-center">
            <Avatar id={payer.id} size="sm" />
          </span>
        ) : null}
        <span className="min-w-0 truncate">{payer?.label ?? '낸 사람 고르기'}</span>
        <Icon name="chevron-down" size={16} className="shrink-0" />
      </button>

      {anchor ? (
        <AnchoredMenu anchor={anchor} testId="payer-menu" onClose={() => setAnchor(null)}>
          <p className="px-3 pb-1 pt-2 text-micro font-normal text-ink-muted">누가 냈나요?</p>
          {people.map((person) => (
            <button
              key={person.id}
              type="button"
              role="menuitemradio"
              aria-checked={person.id === payer?.id}
              data-testid="payer-option"
              data-profile={person.id}
              onClick={() => {
                setAnchor(null);
                onChange(person.id);
              }}
              className={POPOVER_ROW_CLASS}
            >
              <Avatar id={person.id} size="md" />
              <span className="min-w-0 flex-1 truncate">{person.label}</span>
              {person.id === payer?.id ? <Icon name="check" size={16} /> : null}
            </button>
          ))}
        </AnchoredMenu>
      ) : null}
    </>
  );
}
