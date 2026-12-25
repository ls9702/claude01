/**
 * 서버가 말해 준 것들 (M46/M47).
 *
 * Three facts arrive on every `?meta=1` probe — the cheapest request the app
 * makes, already running every few seconds — and none of them belongs in the
 * workspace: they are about the **server**, not about the trip.
 *
 *   session   which workspace everybody is looking at   (M46)
 *   locked    is it read-only right now (보관)           (M47)
 *   notice    the administrator's one-line 공지          (M47)
 *   profiles  per-session display names / avatars        (M47)
 *
 * Deliberately *not* persisted, with one exception. Every one of these is
 * re-learned within one poll of opening the app, and a stale copy from three
 * days ago showing a 공지 that has since been taken down would be worse than
 * showing nothing. Which notice this device has dismissed is remembered too, but
 * that lives in `sync/notice.ts` where the dismissal is made.
 *
 * 예외는 **이름**이다 (M60). 여행마다 일행이 다르므로 기본 이름은 대개 남의
 * 이름이고, 비행기 안에서 열면 한 번도 다시 배우지 못한다. 며칠 묵은 이름은
 * 그래도 그 사람의 이름이다.
 */

import { create } from 'zustand';
import type { ProfileOverrides, ServerNotice, SyncMeta } from '../sync/api';
import { DEFAULT_SESSION_ID } from '../sync/session';

export interface ServerStateStore {
  /** The session the server last said it was serving. */
  session: string;
  /** True while the active session is 보관 (read-only). */
  locked: boolean;
  /** The current 공지, or `null`. */
  notice: ServerNotice | null;
  /** Who is on the trip, or `null` for "use the defaults". */
  profiles: ProfileOverrides | null;

  /** Adopts everything a meta/envelope response carried. */
  applyMeta: (meta: SyncMeta) => void;
  /** 관리자가 방금 저장한 일행 — 다음 폴링을 기다리지 않고 이 기기부터 (M61). */
  applyProfiles: (profiles: ProfileOverrides | null) => void;
  /** Back to "we have not heard from a server" (해제, and tests). */
  reset: () => void;
}

const PROFILES_KEY = 'trip-board/server-profiles';

/** 마지막으로 들은 이름들. 없거나 읽을 수 없으면 `null` — 기본 이름을 쓴다. */
export function loadRememberedProfiles(): ProfileOverrides | null {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(PROFILES_KEY) ?? 'null');
    return typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as ProfileOverrides | null) : null;
  } catch {
    return null;
  }
}

function rememberProfiles(profiles: ProfileOverrides | null): void {
  try {
    if (profiles) localStorage.setItem(PROFILES_KEY, JSON.stringify(profiles));
    else localStorage.removeItem(PROFILES_KEY);
  } catch {
    /* 사생활 보호 모드 — 다음에 열 때 다시 배운다 */
  }
}

const EMPTY = {
  session: DEFAULT_SESSION_ID,
  locked: false,
  notice: null,
  profiles: null,
} as const;

export const useServerStateStore = create<ServerStateStore>()((set) => ({
  ...EMPTY,
  profiles: loadRememberedProfiles(),

  applyMeta: (meta) => {
    if (meta.profiles !== undefined) rememberProfiles(meta.profiles);
    set((state) => ({
      session: meta.session ?? state.session,
      locked: meta.locked === true,
      // `undefined` means the field was not in the response at all — a pre-M47
      // server — and must leave what we have alone. `null` is an answer.
      notice: meta.notice === undefined ? state.notice : meta.notice,
      profiles: meta.profiles === undefined ? state.profiles : meta.profiles,
    }));
  },

  applyProfiles: (profiles) => {
    rememberProfiles(profiles);
    set({ profiles });
  },

  reset: () => {
    rememberProfiles(null);
    set({ ...EMPTY });
  },
}));

/** The store as a plain read, for modules that must not subscribe. */
export const getServerState = (): ServerStateStore => useServerStateStore.getState();
