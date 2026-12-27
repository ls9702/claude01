/**
 * `server/archive.php`와 말하는 곳 (M46 · M64).
 *
 * 사진은 본문에 바이트 그대로 싣는다. `FormData`도 변환도 없다 — `File`은 이미
 * `Blob`이라 `fetch`가 그대로 흘려보내고, 그래서 「원본 그대로」가 사실이 된다.
 *
 * 어느 여행의 사진인지 함께 보낸다. 서버는 여행마다 폴더를 나누고, NAS가 그 폴더째
 * 가져간다. 이름은 그 폴더를 연 사람이 알아보라고 보내는 것이다.
 */

import { isConfigured, loadSettings, normalizeBaseUrl, type SyncSettings } from '../sync/settings';

/** 20MB 원본이 폰의 상향 회선으로 올라간다 — 카드 사진의 30초와는 다른 일이다. */
export const ARCHIVE_TIMEOUT_MS = 180_000;

/** 지금 상태를 묻는 짧은 요청의 한도. */
const STATUS_TIMEOUT_MS = 10_000;

/** 원본이 들어갈 여행. */
export interface ArchiveTrip {
  id: string;
  title: string;
}

/** Where the bytes landed, as `archive.php` reports it. */
export interface ArchiveUploadResult {
  /** `2026-11-osaka/<여행 id>/IMG_0001-1a2b3c4d5e6f.jpg` — 서버의 실제 경로가 아니다. */
  path: string;
  name: string;
  bytes: number;
  /** 같은 사진이 이미 서버나 NAS에 있어 새로 적지 않았다. */
  already: boolean;
}

/** 한 여행의 원본이 어디까지 갔는가. */
export interface ArchiveStatus {
  /** 지금 올릴 수 있는가. 아니면 `detail`이 이유를 말한다. */
  writable: boolean;
  detail: string;
  /** 서버에 있고 NAS가 아직 받지 않은 장수. */
  waiting: number;
  /** NAS가 받은 장수 — 서버에서 지워진 것도 센다. */
  moved: number;
  /** NAS 작업이 마지막으로 다녀간 때(ms). 한 번도 없었으면 `null`. */
  checkedAt: number | null;
}

/** A failure with a Korean sentence the sheet can show as-is. */
export class ArchiveError extends Error {
  status: number;
  /** 서버의 오류 이름. 연결조차 못 했으면 `''`. */
  code: string;

  constructor(message: string, status = 0, code = '') {
    super(message);
    this.name = 'ArchiveError';
    this.status = status;
    this.code = code;
  }

  /** 다음 사진을 보내 봐야 같은 답이 올 실패인가 — 폰의 데이터만 쓰게 된다. */
  get stopsBatch(): boolean {
    return ['no_space', 'no_folder', 'bad_trip', 'not_configured'].includes(this.code);
  }
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null;

const count = (value: unknown): number => (typeof value === 'number' && value > 0 ? value : 0);

function timeoutSignal(ms: number): AbortSignal | undefined {
  try {
    return AbortSignal.timeout?.(ms);
  } catch {
    return undefined;
  }
}

/** 두 요청이 같이 쓰는 몸통. 서버가 한국어로 적어 준 이유를 그대로 올린다. */
async function request(
  query: Record<string, string>,
  init: RequestInit,
  timeoutMs: number,
  settings: SyncSettings,
): Promise<Record<string, unknown>> {
  if (!isConfigured(settings)) {
    throw new ArchiveError('동기화 주소가 설정되지 않았어요');
  }

  let response: Response;
  try {
    response = await fetch(
      `${normalizeBaseUrl(settings.baseUrl)}/archive.php?${new URLSearchParams(query)}`,
      {
        ...init,
        headers: { 'X-Sync-Token': settings.token, Accept: 'application/json', ...init.headers },
        signal: timeoutSignal(timeoutMs),
        cache: 'no-store',
        credentials: 'omit',
      },
    );
  } catch {
    throw new ArchiveError('서버에 연결할 수 없어요');
  }

  const body: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    const detail = isRecord(body) && typeof body.detail === 'string' ? body.detail : '';
    const code = isRecord(body) && typeof body.error === 'string' ? body.error : '';
    throw new ArchiveError(
      detail || `보관에 실패했어요 (HTTP ${response.status})`,
      response.status,
      code,
    );
  }
  if (!isRecord(body)) throw new ArchiveError('서버 응답을 이해할 수 없어요', response.status);
  return body;
}

/** 사진 한 장을 보관한다. 실패하면 화면에 그대로 띄울 {@link ArchiveError}. */
export async function uploadArchiveFile(
  file: File,
  trip: ArchiveTrip,
  settings: SyncSettings = loadSettings(),
): Promise<ArchiveUploadResult> {
  const body = await request(
    { name: file.name, trip: trip.id, trip_name: trip.title },
    {
      method: 'POST',
      // 서버는 이름만 보고 이 값은 믿지 않는다. 맞는 값이어야 중간의 프록시가
      // 본문을 건드리지 않는다.
      headers: { 'Content-Type': file.type || 'application/octet-stream' },
      body: file,
    },
    ARCHIVE_TIMEOUT_MS,
    settings,
  );
  if (typeof body.path !== 'string') throw new ArchiveError('서버 응답을 이해할 수 없어요');

  return {
    path: body.path,
    name: typeof body.name === 'string' ? body.name : file.name,
    bytes: typeof body.bytes === 'number' ? body.bytes : file.size,
    already: body.already === true,
  };
}

/** 지금 올릴 수 있는지와, 그 여행의 원본이 어디까지 갔는지를 묻는다. */
export async function fetchArchiveStatus(
  tripId: string,
  settings: SyncSettings = loadSettings(),
): Promise<ArchiveStatus> {
  const body = await request({ check: '1', trip: tripId }, {}, STATUS_TIMEOUT_MS, settings);
  return {
    writable: body.writable === true,
    detail: typeof body.detail === 'string' ? body.detail : '',
    waiting: count(body.waiting),
    moved: count(body.moved),
    // NAS 쪽 작업은 초로 적는다(`date +%s`).
    checkedAt: count(body.checkedAt) > 0 ? count(body.checkedAt) * 1000 : null,
  };
}
