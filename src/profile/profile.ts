/**
 * Who is holding the phone (M13).
 *
 * A trip has a handful of people and no accounts: no password, no token, no
 * server-side identity. The device simply remembers which of them picked it on
 * first open, and every card, comment and receipt written from here is stamped
 * with that choice.
 *
 * The choice lives in `localStorage` for the same reasons the sync settings and
 * the AI toggle do: it is **per-device**, it must never travel to the server
 * inside the workspace blob, and the app has to keep working where
 * `localStorage` does not exist at all (Node/vitest) or is blocked (private
 * mode). A device that cannot remember simply asks again next time — the app
 * still works, the stamps are just missing.
 *
 * Nothing here is a security boundary. Anyone can switch to anyone else in
 * 설정; the profile answers "누가 썼지?", not "may you?".
 *
 * ## 여행마다 다른 일행 (M47 · M61)
 *
 * 여행마다 일행이 다르고 수도 다르다. 그래서 자리(id)와 사람(이름)을 나눈다.
 *
 *  - **자리는 여덟 개이고 바뀌지 않는다**({@link PROFILE_IDS}). id는 카드·코멘트·
 *    지출·메모·읽음 기록에 그대로 적히므로, 바꾸면 지난 기록의 주인이 바뀐다.
 *    `song`·`hoyabom`은 M13부터의 두 자리다.
 *  - **누가 앉았는지는 세션마다 관리자가 정한다.** 이름과 이모지, 그리고 여행에서
 *    빠졌는지(`left`)가 `?meta=1`에 실려 온다. 빠진 사람은 고르는 목록에서만
 *    사라지고, 남긴 글 곁의 이름은 그대로다.
 *  - 아무것도 정하지 않은 세션은 예전처럼 두 사람이다({@link rosterOf}).
 */

import { create } from 'zustand';
import { useServerStateStore } from '../stores/serverState';
import type { ProfileOverrides } from '../sync/api';

/** 한 여행의 자리들, 고르는 순서대로. 서버의 `TB_PROFILE_IDS`와 같다. */
export const PROFILE_IDS = ['song', 'hoyabom', 'p3', 'p4', 'p5', 'p6', 'p7', 'p8'] as const;

export type ProfileId = (typeof PROFILE_IDS)[number];

/** Everything the UI needs to draw one person. */
export interface ProfileDef {
  id: ProfileId;
  /** Display name, shown in the picker and in 설정. */
  label: string;
  /** What goes inside the avatar circle. One or two letters, never more. */
  initials: string;
  /** A token from `utils/colors` — the avatar's fill. */
  colorToken: string;
  /**
   * An emoji the administrator chose, drawn instead of {@link initials} (M47).
   *
   * Absent by default, which is what keeps every existing screen identical:
   * the avatar falls back to the initials it has always shown.
   */
  avatar?: string;
}

export const PROFILES: Record<ProfileId, ProfileDef> = {
  song: { id: 'song', label: 'songlee', initials: 'S', colorToken: 'sky' },
  hoyabom: { id: 'hoyabom', label: 'hoyabom', initials: 'HB', colorToken: 'rose' },
  p3: { id: 'p3', label: '일행 3', initials: '3', colorToken: 'emerald' },
  p4: { id: 'p4', label: '일행 4', initials: '4', colorToken: 'violet' },
  p5: { id: 'p5', label: '일행 5', initials: '5', colorToken: 'orange' },
  p6: { id: 'p6', label: '일행 6', initials: '6', colorToken: 'slate' },
  p7: { id: 'p7', label: '일행 7', initials: '7', colorToken: 'teal' },
  p8: { id: 'p8', label: '일행 8', initials: '8', colorToken: 'amber' },
};

/** 아무것도 정하지 않은 여행의 두 자리 (M13). */
const FOUNDERS: readonly ProfileId[] = ['song', 'hoyabom'];

/** Where the device's choice is kept. */
const PROFILE_KEY = 'trip-board/profile';

/**
 * How long a 마지막 접속 stamp is considered fresh (M13).
 *
 * `markSeen` writes into the workspace, which means it makes the store dirty
 * and rides the next sync. Stamping on every tab focus would turn "누가 봤는지"
 * into a background traffic generator, so callers only re-stamp once the last
 * record is older than this.
 */
export const SEEN_THROTTLE_MS = 10 * 60 * 1000;

/** Narrows anything at all to one of the known ids. */
export function isProfileId(value: unknown): value is ProfileId {
  return (PROFILE_IDS as readonly unknown[]).includes(value);
}

/** `localStorage`, or `null` where it is missing or blocked. */
function storage(): Storage | null {
  try {
    if (typeof localStorage === 'undefined') return null;
    return localStorage;
  } catch {
    return null;
  }
}

/**
 * The remembered profile, or `null` when there is none to be had.
 *
 * Deliberately reads **both** shapes: the JSON string {@link saveProfile}
 * writes (`"song"`) and a bare `song` someone (a test harness, a hand-edited
 * devtools entry) may have put there. Anything else — an old id, a number, a
 * truncated write — reads as "not chosen yet", which lands on the picker rather
 * than on a stamp nobody recognises.
 */
export function loadProfile(): ProfileId | null {
  const store = storage();
  if (!store) return null;
  let raw: string | null;
  try {
    raw = store.getItem(PROFILE_KEY);
  } catch {
    return null;
  }
  if (!raw) return null;

  try {
    const parsed: unknown = JSON.parse(raw);
    if (isProfileId(parsed)) return parsed;
  } catch {
    /* not JSON — fall through to the bare-string reading */
  }
  return isProfileId(raw) ? raw : null;
}

/** Remembers the choice. Failing to write is never fatal. */
export function saveProfile(id: ProfileId): void {
  const store = storage();
  if (!store) return;
  try {
    store.setItem(PROFILE_KEY, JSON.stringify(id));
  } catch {
    /* quota / private mode — the picker just asks again next time */
  }
}

export interface ProfileState {
  /** `null` until someone has picked — that is what raises the picker. */
  profileId: ProfileId | null;
  /** Picks (or switches to) a profile and remembers it on this device. */
  setProfile: (id: ProfileId) => void;
}

export const useProfileStore = create<ProfileState>()((set) => ({
  profileId: loadProfile(),
  setProfile: (id) => {
    saveProfile(id);
    set({ profileId: id });
  },
}));

/**
 * The active profile as a store read, for modules that must not subscribe.
 *
 * `stores/workspaceStore` stamps every new card/comment/expense with this. It
 * is a plain getter rather than a hook precisely so the store stays a store:
 * mutations read the id at the moment they run and never re-render on it.
 */
export const getActiveProfileId = (): ProfileId | null => useProfileStore.getState().profileId;

/** The active profile's definition, or `null` before anyone has picked. */
export function useCurrentProfile(): ProfileDef | null {
  const id = useProfileStore((s) => s.profileId);
  const overrides = useServerStateStore((s) => s.profiles);
  return id ? resolveProfile(id, overrides) : null;
}

/**
 * 지금 이 여행에 있는 사람들, 고르는 순서대로 (M61).
 *
 * 처음 두 자리는 빠졌다고 적히지 않는 한 있고, 나머지는 이름이 적힌 자리만 있다.
 * 모두 빠졌다고 적힌 목록은 고를 수 없는 화면이 되므로 처음 두 자리로 돌아간다.
 */
export function rosterOf(overrides?: ProfileOverrides | null): ProfileId[] {
  const here = PROFILE_IDS.filter((id) => {
    const row = overrides?.[id];
    return row ? row.left !== true : FOUNDERS.includes(id);
  });
  return here.length > 0 ? here : [...FOUNDERS];
}

/* ------------------------------------------------------------------ *
 * 세션별 표시 (M47)
 * ------------------------------------------------------------------ */

/**
 * The definition to draw, with the session's overrides folded in.
 *
 * Pure, and pure on purpose: this is the one rule the whole feature rests on —
 * *no overrides means the built-in definition, unchanged* — and it should be
 * provable without mounting anything. A blank label or a blank emoji is not an
 * override; it is a field somebody cleared, and the default is what belongs
 * there.
 */
export function resolveProfile(id: ProfileId, overrides?: ProfileOverrides | null): ProfileDef {
  const base = PROFILES[id];
  const patch = overrides?.[id];
  if (!patch) return base;

  const label = typeof patch.label === 'string' ? patch.label.trim() : '';
  const avatar = typeof patch.avatar === 'string' ? patch.avatar.trim() : '';
  if (label === '' && avatar === '') return base;

  return {
    ...base,
    // 이름을 바꿨으면 동그라미의 글자도 그 이름의 첫 글자다 (M60). 「하나」 곁의 S는 남의 것이다.
    ...(label && label !== base.label ? { label, initials: [...label][0].toUpperCase() } : {}),
    ...(avatar ? { avatar } : {}),
  };
}

/** {@link resolveProfile} against whatever the server last said (M47). */
export function useProfileDef(id: ProfileId): ProfileDef {
  const overrides = useServerStateStore((s) => s.profiles);
  return resolveProfile(id, overrides);
}

/** Everyone on this trip in picker order, as this session draws them. */
export function useProfileDefs(): ProfileDef[] {
  const overrides = useServerStateStore((s) => s.profiles);
  return rosterOf(overrides).map((id) => resolveProfile(id, overrides));
}

/** The resolved definition for a profile id, for modules that must not subscribe. */
export const profileDef = (id: ProfileId): ProfileDef =>
  resolveProfile(id, useServerStateStore.getState().profiles);
