/**
 * 세션 전환 (M46) — moving this device from one server workspace to another.
 *
 * The administrator flips one pointer on the NAS and every open tab, on every
 * phone, has to follow. This is the client half of that, and it has exactly one
 * job: **swap namespaces without merging and without losing anything.**
 *
 * What happens, in order:
 *
 * 1. The workspace currently in memory is already persisted under the *old*
 *    session's IndexedDB key (that is what `zustand/persist` has been doing all
 *    along), so simply pointing `persist` at the new key leaves the old data
 *    exactly where it was. Switching back later finds it again.
 * 2. The new namespace is read. If this device has been in that session before,
 *    its stored copy is rehydrated; if not, the store is replaced with an
 *    **empty** workspace.
 * 3. The version counter is reset, so the next pull treats the new session's
 *    server copy as something it has never seen.
 *
 * Step 2 is the one that matters. Leaving the old session's trips in memory and
 * letting the ordinary pull merge them against the new session's server copy
 * would fold two groups' trips into one workspace — an LWW merge nobody can
 * undo. Hence `emptyWorkspace()` rather than "keep what we have", and hence
 * `setState` rather than `replaceWorkspace`: the latter marks the store dirty,
 * which would schedule a push of that empty workspace over whatever the new
 * session already has.
 */

import { useServerStateStore } from '../stores/serverState';
import { idbStorage } from '../stores/persistMiddleware';
import { useSyncStore } from '../stores/syncStore';
import { useUiStore } from '../stores/uiStore';
import { useWorkspaceStore } from '../stores/workspaceStore';
import { emptyWorkspace } from '../types/models';
import { resetPhotoMisses } from './photoSync';
import { merge } from './merge';
import {
  hasServerSession,
  isValidSessionId,
  loadServerSession,
  saveServerSession,
  workspaceStorageKey,
} from './session';

/**
 * 이 기기가 서버를 **처음** 만나는 중인가 (M56).
 *
 * 그렇다면 여기 있는 여행은 어느 세션의 것도 아니다 — 코드를 넣기 전에 가져온
 * 백업이거나, 「나중에」를 누르고 만든 여행이다. 세션 id만으로는 모자란다: M56
 * 이전의 기기는 `default`를 따로 적지 않았으므로, 동기화한 적이 있는지도 본다.
 */
export const isFirstContact = (): boolean =>
  !hasServerSession() && useSyncStore.getState().lastSyncedAt === undefined;

/**
 * 처음 만난 세션으로 이 기기의 여행을 데려간다.
 *
 * 이 길이 없던 때는 `default`가 아닌 세션을 만나는 순간 화면이 텅 비었다. 데이터는
 * 옛 이름공간에 남아 있었지만 꺼내 볼 화면이 없었고, 상단에는 「동기화됨」이 떴다.
 */
async function carryInto(nextId: string): Promise<void> {
  const workspace = useWorkspaceStore;
  const carried = workspace.getState().workspace;
  const oldKey = workspaceStorageKey(loadServerSession());
  const key = workspaceStorageKey(nextId);

  workspace.persist.setOptions({ name: key });
  if (await idbStorage.getItem(key)) {
    await workspace.persist.rehydrate();
    workspace.getState().replaceWorkspace(merge(workspace.getState().workspace, carried));
  } else {
    // 값은 그대로지만 `dirty`를 켜서 새 이름으로 적고, 서버에도 올리게 한다.
    workspace.getState().replaceWorkspace(carried);
  }

  // 새 자리에 적힌 것을 확인하고서야 옛 자리를 비운다. 남겨 두면 언젠가 이 기기가
  // `default`를 만났을 때 그쪽에 섞여 들어간다.
  if (await idbStorage.getItem(key)) await idbStorage.removeItem(oldKey);
}

/**
 * Moves this device into `nextId`. Resolves `true` when it actually moved.
 *
 * A no-op — and cheap enough to call on every poll — when the id is the one we
 * are already in, or is not a valid session id at all (a garbled response must
 * never be able to strand a device in a namespace that does not exist).
 */
export async function adoptServerSession(nextId: string | null | undefined): Promise<boolean> {
  if (!isValidSessionId(nextId)) return false;
  const first = isFirstContact();
  if (nextId === loadServerSession()) {
    // `default`도 적어 둔다: 다음에 세션이 바뀌면 그때는 「처음」이 아니다.
    saveServerSession(nextId);
    return false;
  }

  if (first && Object.keys(useWorkspaceStore.getState().workspace.trips).length > 0) {
    await carryInto(nextId);
    saveServerSession(nextId);
    useServerStateStore.setState({ session: nextId });
    useSyncStore.getState().setServerVersion(0);
    return true;
  }

  const workspace = useWorkspaceStore;
  const key = workspaceStorageKey(nextId);

  // From here on, every persist write lands in the new namespace. The old one
  // keeps the bytes it already has — that is the "유실 0" half of the promise.
  workspace.persist.setOptions({ name: key });
  saveServerSession(nextId);
  useServerStateStore.setState({ session: nextId });

  // Asked directly rather than inferred from `rehydrate()`: zustand's rehydrate
  // leaves the current state alone when there is nothing stored, and "leaves it
  // alone" is precisely the outcome that would carry the old session's trips
  // into the new one.
  let stored: string | null = null;
  try {
    stored = await idbStorage.getItem(key);
  } catch {
    stored = null;
  }

  if (stored) {
    await workspace.persist.rehydrate();
  } else {
    workspace.setState({ workspace: emptyWorkspace(), dirty: false, hydrated: true });
  }

  // A trip id from the old session names nothing here, and a view holding one
  // renders an empty screen with no way back to the list.
  useUiStore.getState().setActiveTrip(undefined);

  // The new session's counter starts unknown, so the next pull adopts whatever
  // is there instead of believing it is already up to date.
  useSyncStore.getState().setServerVersion(0);
  // "This id is not on the server" was a claim about the *old* session's photo
  // folder; the new one has its own.
  resetPhotoMisses();

  return true;
}
