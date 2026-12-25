import { useEffect, useState } from 'react';
import { useServerStateStore } from '../../stores/serverState';
import { useSyncStore } from '../../stores/syncStore';
import { useWorkspaceStore } from '../../stores/workspaceStore';
import { loadDismissedNotice, saveDismissedNotice, shouldShowNotice } from '../../sync/notice';
import Icon from './Icon';

/**
 * 공지 (M47) — the administrator's one line, above every tab.
 *
 * The two people using this app are not in the same room and do not read the
 * same chat. "내일 아침에 서버 껐다 켤게요" had nowhere to live: the 메모 탭 is
 * the trip's conversation and a message there scrolls away in an hour.
 *
 * Neutral, never alarming. It sits exactly where {@link PersistBanner} sits and
 * looks nothing like it, because that one means *your data is not being saved*
 * and this one means *someone left you a note*. A warning tone here would spend
 * the alarm the other banner needs.
 *
 * Dismissal is per device and keyed by the **text** (`sync/notice`): closing it
 * closes this notice, and a different sentence is a different notice. Nothing
 * about it travels to the server — the administrator posts once and takes it
 * down when it stops being true, rather than watching who has read it.
 *
 * ## 보관 (read-only) rides along
 *
 * A second, quieter line for the state where pushes are being refused with 423.
 * It belongs here rather than on the sync chip because the chip is a dot in a
 * corner and this is something the user has to *know*: what they type is
 * staying on this phone. Not dismissible — unlike a 공지 it is not news, it is
 * a condition, and it goes away by itself when the administrator unlocks it.
 *
 * 서버에 올리지 못한 변경이 있을 때도 같은 이유로 여기서 말한다. 구석의 점 하나로는
 * 두 사람이 몇 시간씩 따로 계획을 짜게 된다.
 */
export default function NoticeBanner() {
  const notice = useServerStateStore((s) => s.notice);
  const locked = useServerStateStore((s) => s.locked);
  const [dismissed, setDismissed] = useState<string | null>(() => loadDismissedNotice());

  const showNotice = shouldShowNotice(notice, dismissed);
  const status = useSyncStore((s) => s.status);
  const lastError = useSyncStore((s) => s.lastError);
  const dirty = useWorkspaceStore((s) => s.dirty);
  // 다시 시도하는 동안(`syncing`)에는 앞의 말을 그대로 둔다 — 30초마다 깜빡이지 않게.
  const [failure, setFailure] = useState<string | null>(null);
  useEffect(() => {
    if (status === 'offline') setFailure('연결되면 저절로 올라가요.');
    else if (status === 'error') setFailure(lastError ?? '');
    else if (status !== 'syncing') setFailure(null);
  }, [status, lastError]);
  const unsent = failure !== null && dirty && !locked;

  if (!showNotice && !locked && !unsent) return null;

  const close = (): void => {
    const text = notice?.text ?? '';
    if (text === '') return;
    saveDismissedNotice(text);
    setDismissed(text);
  };

  return (
    <div className="mx-4 mt-3 shrink-0 space-y-2">
      {showNotice && notice ? (
        <div
          role="status"
          data-testid="notice-banner"
          className="flex items-center gap-3 rounded-md border border-line bg-sunken px-3 py-2 text-label text-ink-muted"
        >
          <Icon name="info" size={16} className="shrink-0 text-ink-faint" />
          <p className="min-w-0 flex-1 whitespace-pre-wrap break-words">{notice.text}</p>
          <button
            type="button"
            data-testid="notice-banner-close"
            aria-label="공지 닫기"
            onClick={close}
            className="grid h-9 w-9 shrink-0 place-items-center rounded-full text-ink-faint transition-colors duration-[140ms] ease-quick hover:bg-line hover:text-ink"
          >
            <Icon name="close" size={16} />
          </button>
        </div>
      ) : null}

      {locked ? (
        <p
          role="status"
          data-testid="session-locked-banner"
          className="flex items-center gap-2 rounded-md border border-line bg-sunken px-3 py-2 text-micro font-normal text-ink-muted"
        >
          <Icon name="lock" size={16} className="shrink-0 text-ink-faint" />
          보관된 세션이에요 — 읽기 전용이라 변경한 내용은 서버에 저장되지 않아요.
        </p>
      ) : null}

      {unsent ? (
        <p
          role="status"
          data-testid="unsent-banner"
          className="flex items-center gap-2 rounded-md border border-warn/35 bg-warn-wash px-3 py-2 text-micro font-normal text-warn-ink"
        >
          <Icon name="alert" size={16} className="shrink-0 text-warn" />
          <span className="min-w-0">바뀐 내용이 아직 이 기기에만 있어요. {failure}</span>
        </p>
      ) : null}
    </div>
  );
}
