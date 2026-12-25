import { useState } from 'react';
import { PROFILE_IDS, rosterOf, type ProfileId } from '../../profile/profile';
import type { ProfileOverrides } from '../../sync/api';
import {
  BTN_SIZE_SM,
  INLINE_INPUT_CLASS,
  LABEL_CLASS,
  SECONDARY_BUTTON_CLASS,
  withBtnSize,
} from './formStyles';

/**
 * 관리자 화면의 「일행」 (M61) — 이 여행에 누가 있는가.
 *
 * 자리(id)는 카드와 메모에 적혀 있어 지울 수 없다. 그래서 「빼기」는 지우는 것이
 * 아니라 고르는 목록에서만 내리는 것이고, 남긴 글 곁의 이름은 그대로다. 아직
 * 저장하지 않은 자리만 흔적 없이 사라진다.
 */

interface Draft {
  label: string;
  avatar: string;
  here: boolean;
}

type Drafts = Partial<Record<ProfileId, Draft>>;

/** 이름을 비워 두어도 부를 이름이 있는 두 자리 (M13). */
const NAMED: Partial<Record<ProfileId, string>> = { song: 'songlee', hoyabom: 'hoyabom' };

function draftsOf(profiles: ProfileOverrides | null | undefined): Drafts {
  const here = rosterOf(profiles);
  const out: Drafts = {};
  for (const id of PROFILE_IDS) {
    const row = profiles?.[id];
    if (!row && !here.includes(id)) continue;
    out[id] = { label: row?.label ?? '', avatar: row?.avatar ?? '', here: here.includes(id) };
  }
  return out;
}

interface SessionPeopleProps {
  profiles: ProfileOverrides | null | undefined;
  busy: boolean;
  onSave: (profiles: ProfileOverrides) => void;
}

export default function SessionPeople({ profiles, busy, onSave }: SessionPeopleProps) {
  const [drafts, setDrafts] = useState<Drafts>(() => draftsOf(profiles));

  const ids = PROFILE_IDS.filter((id) => drafts[id]);
  const here = ids.filter((id) => drafts[id]?.here);
  const gone = ids.filter((id) => !drafts[id]?.here);
  const free = PROFILE_IDS.find((id) => !drafts[id]);
  /** 이름 없는 세 번째부터의 자리는 저장되지 않는다 — 조용히 사라지기 전에 말한다. */
  const nameless = here.some((id) => !NAMED[id] && drafts[id]?.label.trim() === '');

  const patch = (id: ProfileId, change: Partial<Draft>): void =>
    setDrafts((current) => {
      const row = current[id] ?? { label: '', avatar: '', here: true };
      return { ...current, [id]: { ...row, ...change } };
    });

  const remove = (id: ProfileId): void => {
    if (profiles?.[id] || NAMED[id]) {
      // 이름을 지운 채 빼면 남은 글이 주인을 잃는다 — 저장돼 있던 이름으로 되돌린다.
      patch(id, { here: false, label: drafts[id]?.label.trim() || (profiles?.[id]?.label ?? '') });
      return;
    }
    setDrafts(({ [id]: _dropped, ...rest }) => rest);
  };

  const save = (): void => {
    const out: ProfileOverrides = {};
    for (const id of ids) {
      const row = drafts[id];
      if (!row) continue;
      out[id] = { label: row.label, avatar: row.avatar, ...(row.here ? {} : { left: true as const }) };
    }
    onSave(out);
  };

  return (
    <div>
      <h4 className={LABEL_CLASS}>일행</h4>
      <ul className="mt-1 space-y-2">
        {here.map((id, index) => (
          <li key={id} data-testid="admin-person" data-profile={id} className="flex items-center gap-2">
            <input
              data-testid={`admin-profile-label-${id}`}
              aria-label={`일행 ${index + 1} 이름`}
              value={drafts[id]?.label ?? ''}
              onChange={(event) => patch(id, { label: event.target.value })}
              placeholder={NAMED[id] ?? '이름'}
              className={`${INLINE_INPUT_CLASS} min-w-0 flex-1`}
            />
            <input
              data-testid={`admin-profile-avatar-${id}`}
              aria-label={`일행 ${index + 1} 이모지`}
              value={drafts[id]?.avatar ?? ''}
              onChange={(event) => patch(id, { avatar: event.target.value })}
              placeholder="🙂"
              className={`${INLINE_INPUT_CLASS} w-14 shrink-0 text-center placeholder:opacity-35`}
            />
            <button
              type="button"
              data-testid={`admin-profile-remove-${id}`}
              onClick={() => remove(id)}
              disabled={busy || here.length < 2}
              className={`${withBtnSize(SECONDARY_BUTTON_CLASS, BTN_SIZE_SM)} shrink-0`}
            >
              빼기
            </button>
          </li>
        ))}
      </ul>

      {gone.length > 0 ? (
        <ul className="mt-3 space-y-1">
          {gone.map((id) => (
            <li key={id} className="flex items-center gap-2 text-label font-normal text-ink-muted">
              <span className="min-w-0 flex-1 truncate">
                {drafts[id]?.label || NAMED[id]} · 여행에서 빠짐
              </span>
              <button
                type="button"
                data-testid={`admin-profile-back-${id}`}
                onClick={() => patch(id, { here: true })}
                disabled={busy}
                className={`${withBtnSize(SECONDARY_BUTTON_CLASS, BTN_SIZE_SM)} shrink-0`}
              >
                다시 넣기
              </button>
            </li>
          ))}
        </ul>
      ) : null}

      <div className="mt-3 flex items-center gap-2">
        <button
          type="button"
          data-testid="admin-profile-add"
          onClick={() => free && patch(free, {})}
          disabled={busy || !free}
          className={withBtnSize(SECONDARY_BUTTON_CLASS, BTN_SIZE_SM)}
        >
          사람 추가
        </button>
        <button
          type="button"
          data-testid="admin-profiles-save"
          onClick={save}
          disabled={busy || nameless}
          className={withBtnSize(SECONDARY_BUTTON_CLASS, BTN_SIZE_SM)}
        >
          일행 저장
        </button>
      </div>
      <p data-testid="admin-profiles-note" className="mt-2 text-micro font-normal text-ink-faint">
        {nameless
          ? '추가한 사람의 이름을 적어야 저장할 수 있어요.'
          : `한 여행에 ${PROFILE_IDS.length}명까지예요. 빼도 남긴 글은 그대로이고, 접속까지 막으려면 접속 코드를 바꿔야 해요.`}
      </p>
    </div>
  );
}
