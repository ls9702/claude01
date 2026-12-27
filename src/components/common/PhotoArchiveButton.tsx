import { useEffect, useMemo, useRef, useState, type ChangeEvent } from 'react';
import {
  ArchiveError,
  fetchArchiveStatus,
  uploadArchiveFile,
  type ArchiveStatus,
} from '../../archive/archiveApi';
import {
  describeArchive,
  isArchivableName,
  safeArchiveName,
  summarizeArchive,
  type ArchiveResult,
} from '../../archive/archiveFiles';
import { useUiStore } from '../../stores/uiStore';
import { useWorkspaceStore } from '../../stores/workspaceStore';
import type { Id } from '../../types/models';
import { isConfigured } from '../../sync/settings';
import { formatStamp } from '../../utils/time';
import Icon from './Icon';
import Select from './Select';
import Sheet from './Sheet';
import { LABEL_CLASS, PAGE_ICON_BUTTON_CLASS, PRIMARY_BUTTON_CLASS } from './formStyles';

/**
 * 📤 사진 보관 (M46 · M64) — 원본을 그대로 올려 두는 곳.
 *
 * 계획의 일부가 아니다. 워크스페이스는 이 파일들을 가리키지 않고, 앱은 다시 읽지
 * 않는다. 사진을 남겨 두고 싶은 순간에 폰에 이미 열려 있는 앱이라 여기에 있다.
 *
 * 원본은 여행마다 다른 폴더로 가고, 그 폴더를 NAS가 가져간다. 그래서 여행이 여럿이면
 * 어느 여행의 사진인지 먼저 보여 준다.
 *
 * 한 장씩 차례로 올린다 — 수십 MB짜리를 한꺼번에 보내면 뒤의 여행 저장이 굶는다.
 * 사진이 아닌 파일은 거절하지 않고 건너뛴다: 스무 장 중 하나가 화면 녹화라고 스무
 * 장을 다 돌려보내면 쓸모가 없다.
 */
function PhotoArchiveSheet({ onClose }: { onClose: () => void }) {
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  /** `{done, total}` while uploading — what "3/12" is made of. */
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [results, setResults] = useState<ArchiveResult[]>([]);

  const allTrips = useWorkspaceStore((s) => s.workspace.trips);
  const trips = useMemo(
    () => Object.values(allTrips).sort((a, b) => b.createdAt - a.createdAt),
    [allTrips],
  );
  const [picked, setPicked] = useState<Id | null>(() => useUiStore.getState().activeTripId ?? null);
  const trip = trips.find((item) => item.id === picked) ?? trips[0];
  const tripId = trip?.id;

  const [status, setStatus] = useState<ArchiveStatus | null>(null);
  useEffect(() => {
    if (!tripId || busy) return;
    let live = true;
    setStatus(null);
    // 상태를 못 받아도 올리는 데는 지장이 없다 — 그때는 줄 하나가 비어 있을 뿐이다.
    fetchArchiveStatus(tripId).then(
      (next) => live && setStatus(next),
      () => {},
    );
    return () => {
      live = false;
    };
  }, [tripId, busy]);

  const handlePick = async (event: ChangeEvent<HTMLInputElement>): Promise<void> => {
    const files = [...(event.target.files ?? [])];
    // Cleared immediately so picking the same photos twice fires `change` again.
    event.target.value = '';
    if (files.length === 0 || !trip) return;

    setBusy(true);
    setResults([]);
    setProgress({ done: 0, total: files.length });

    const collected: ArchiveResult[] = [];
    /** 남은 사진도 똑같이 거절될 이유 — 그 뒤로는 보내지 않는다. */
    let stopped: string | null = null;
    for (const file of files) {
      const name = safeArchiveName(file.name) ?? file.name;
      if (!isArchivableName(file.name)) {
        collected.push({ name: file.name, outcome: 'skipped', detail: '사진 파일이 아니에요' });
      } else if (stopped !== null) {
        collected.push({ name, outcome: 'failed', detail: '보내지 않았어요' });
      } else {
        try {
          const { already } = await uploadArchiveFile(file, trip);
          collected.push({ name, outcome: 'ok', detail: already ? '이미 보관돼 있어요' : '보관됨' });
        } catch (err) {
          const detail = err instanceof ArchiveError ? err.message : '보관에 실패했어요';
          if (err instanceof ArchiveError && err.stopsBatch) stopped = detail;
          collected.push({ name, outcome: 'failed', detail });
        }
      }
      // Rebuilt on every file rather than at the end: a twenty-photo batch is a
      // minute of staring at a screen, and the rows arriving one by one is the
      // difference between "working" and "frozen".
      setResults([...collected]);
      setProgress({ done: collected.length, total: files.length });
    }

    setBusy(false);
  };

  return (
    <Sheet
      title="사진 보관"
      testId="photo-archive"
      onClose={onClose}
      footer={
        <button
          type="button"
          data-testid="photo-archive-pick"
          onClick={() => input.current?.click()}
          disabled={busy || !trip}
          className={`${PRIMARY_BUTTON_CLASS} w-full`}
        >
          <Icon name="camera" size={16} />
          사진 고르기
        </button>
      }
    >
      <div className="space-y-4">
        <p className="text-label font-normal text-ink-muted">
          고른 사진을 원본 그대로 서버에 보관해요. 계획이나 카드에는 나타나지 않아요.
        </p>

        {trip ? (
          <div>
            <label htmlFor="photo-archive-trip" className={LABEL_CLASS}>
              어느 여행의 사진인가요?
            </label>
            <Select
              id="photo-archive-trip"
              data-testid="photo-archive-trip"
              value={trip.id}
              disabled={busy}
              onChange={(event) => {
                setPicked(event.target.value);
                setResults([]);
                setProgress(null);
              }}
              className="mt-1"
            >
              {trips.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.title}
                </option>
              ))}
            </Select>
            {status ? (
              <p
                data-testid="photo-archive-status"
                data-waiting={status.waiting}
                data-moved={status.moved}
                className="mt-2 text-micro font-normal text-ink-muted"
              >
                {status.writable ? describeArchive(status) : status.detail}
                {status.writable && status.checkedAt !== null
                  ? ` (${formatStamp(status.checkedAt)} 확인)`
                  : null}
              </p>
            ) : null}
          </div>
        ) : (
          <p data-testid="photo-archive-no-trip" className="text-label font-normal text-ink-muted">
            여행을 먼저 만들면 그 여행의 폴더에 보관할 수 있어요.
          </p>
        )}

        <input
          ref={input}
          data-testid="photo-archive-input"
          type="file"
          accept="image/*"
          multiple
          onChange={(event) => void handlePick(event)}
          className="hidden"
        />

        {progress ? (
          <p
            data-testid="photo-archive-progress"
            data-done={progress.done}
            data-total={progress.total}
            className="text-label font-semibold tabular-nums text-ink"
          >
            {busy ? `보관하는 중 ${progress.done}/${progress.total}` : summarizeArchive(results)}
          </p>
        ) : null}

        {results.length > 0 ? (
          <ul className="space-y-1">
            {results.map((result, index) => (
              <li
                key={`${result.name}-${index}`}
                data-testid="photo-archive-row"
                data-outcome={result.outcome}
                className="flex items-baseline gap-2 border-b border-line py-2 text-micro font-normal"
              >
                <Icon
                  name={result.outcome === 'ok' ? 'check' : 'alert'}
                  size={16}
                  className={`shrink-0 ${result.outcome === 'ok' ? 'text-ok' : 'text-ink-faint'}`}
                />
                <span className="min-w-0 flex-1 truncate text-ink">{result.name}</span>
                <span className="max-w-[65%] text-right text-ink-faint">{result.detail}</span>
              </li>
            ))}
          </ul>
        ) : null}
      </div>
    </Sheet>
  );
}

/**
 * The button. Hidden entirely on a device with no server to file to — the same
 * feature detection every other server-dependent affordance in this app uses,
 * so the GitHub Pages build is unchanged.
 */
export default function PhotoArchiveButton() {
  const [open, setOpen] = useState(false);
  if (!isConfigured()) return null;

  return (
    <>
      <button
        type="button"
        data-testid="photo-archive-open"
        onClick={() => setOpen(true)}
        aria-label="사진 보관"
        title="사진 보관"
        className={PAGE_ICON_BUTTON_CLASS}
      >
        <Icon name="upload" size={20} />
      </button>

      {open ? <PhotoArchiveSheet onClose={() => setOpen(false)} /> : null}
    </>
  );
}
