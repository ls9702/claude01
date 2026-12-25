/**
 * 접속 코드 (M56) — 공개 주소의 문.
 *
 * M14의 부트스트랩 파일은 동기화 토큰을 **그대로 싣고** 있었다: 페이지를 여는
 * 사람은 누구나 토큰을 받는다. 집 안 NAS에서는 감수한 맞바꿈이었지만, 서버가
 * 인터넷에 공개되면 그 파일은 자물쇠에 꽂아 둔 열쇠다. 그래서 새 배포의 파일은
 * 토큰 대신 `"requireCode": true`만 싣고, 토큰은 사람이 한 번 입력한다.
 *
 *  - 기기마다 **한 번**이다. 맞은 코드는 동기화 설정에 저장되고(지금까지의
 *    토큰과 같은 자리), 다음부터는 묻지 않는다. 오프라인에서도 열린다.
 *  - 서버가 코드를 거절하면(코드를 바꾼 날) 다시 묻는다. 이 기기에 쌓인 여행은
 *    그대로 두고, 새 코드가 들어오면 이어서 동기화한다.
 *  - 긴 코드를 폰에 치는 일은 고역이라 초대 링크를 받는다: `…/#code=<코드>`.
 *    `#` 뒤는 브라우저가 서버로 보내지 않으므로 접속 기록에도 남지 않는다.
 */

import { create } from 'zustand';
import { useServerStateStore } from '../stores/serverState';
import { SyncError, fetchMeta } from './api';
import { normalizeBaseUrl, saveSettings } from './settings';

/** 왜 묻고 있나 — 처음 온 기기인가, 쓰던 코드가 거절됐나. */
export type AccessReason = 'first' | 'rejected';

export interface AccessGate {
  baseUrl: string;
  reason: AccessReason;
}

interface AccessState {
  /** 지금 코드를 물어야 하는가. `null`이면 문은 열려 있다. */
  gate: AccessGate | null;
  /** 이 배포가 코드를 요구하는 주소 — 거절됐을 때 다시 물을 수 있는 근거. */
  baseUrl: string | null;
  /** 부트스트랩 파일을 읽어 봤는가. 그 전에는 「누구세요?」도 이르다. */
  settled: boolean;
  /** 서버가 코드를 요구한다. `configured`면 묻지 않고 근거만 적어 둔다. */
  require: (baseUrl: string, configured: boolean) => void;
  /** 서버가 저장된 코드를 거절했다 (401). */
  reject: () => void;
  /** 「나중에」 — 이번 실행 동안은 이 기기의 사본으로 쓴다. */
  dismiss: () => void;
  open: () => void;
  settle: () => void;
}

/** 이번 실행에서 「나중에」를 눌렀나. 폴링마다 다시 막아서지 않기 위해서다. */
let dismissed = false;
/**
 * 부트스트랩 파일보다 401이 먼저 왔나. 엔진은 저장된 코드로 곧장 동기화를
 * 시작하므로 그 답이 파일보다 빠를 수 있다 — 흘려버리면 다음 동기화까지 조용하다.
 */
let rejectedEarly = false;

export const useAccessStore = create<AccessState>()((set, get) => ({
  gate: null,
  baseUrl: null,
  settled: false,
  require: (baseUrl, configured) => {
    set({ baseUrl, gate: configured ? get().gate : { baseUrl, reason: 'first' } });
    if (configured && rejectedEarly) get().reject();
    rejectedEarly = false;
  },
  reject: () => {
    const { baseUrl, gate } = get();
    if (baseUrl === null) rejectedEarly = true;
    if (baseUrl === null || gate !== null || dismissed) return;
    set({ gate: { baseUrl, reason: 'rejected' } });
  },
  dismiss: () => {
    dismissed = true;
    set({ gate: null });
  },
  open: () => {
    dismissed = false;
    set({ gate: null });
  },
  settle: () => set({ settled: true }),
}));

/* ------------------------------------------------------------------ *
 * 초대 링크
 * ------------------------------------------------------------------ */

let inviteCode: string | null = null;

/** `#code=…`에서 코드를 읽는다. 다른 모양의 해시는 `null`. */
export function parseInviteCode(hash: string): string | null {
  const match = /^#code=(.+)$/.exec(hash);
  if (!match) return null;
  try {
    return decodeURIComponent(match[1]).trim() || null;
  } catch {
    return null;
  }
}

/**
 * 주소창의 코드를 챙기고 **곧바로 지운다** — 렌더링보다 먼저 부른다(`main.tsx`).
 *
 * 늦으면 해시 라우터가 모르는 해시로 보고 `#/trips`로 고쳐 써 버린다. 지우는
 * 이유는 화면 공유나 「주소 복사」에 코드가 딸려 나가지 않게 하기 위해서다.
 */
export function captureInviteCode(): void {
  if (typeof window === 'undefined') return;
  const code = parseInviteCode(window.location.hash);
  if (code === null) return;
  inviteCode = code;
  window.history.replaceState(null, '', window.location.pathname + window.location.search);
}

/** 챙겨 둔 초대 코드를 한 번 꺼낸다. */
export function takeInviteCode(): string | null {
  const code = inviteCode;
  inviteCode = null;
  return code;
}

/** 동행에게 보낼 링크. */
export const inviteLink = (code: string): string =>
  `${window.location.origin}${window.location.pathname}#code=${encodeURIComponent(code)}`;

/* ------------------------------------------------------------------ *
 * 코드 확인
 * ------------------------------------------------------------------ */

/** 실패를 사람이 할 수 있는 말로. */
export function accessMessage(err: unknown): string {
  if (!(err instanceof SyncError)) return '확인하지 못했어요. 잠시 후 다시 시도해 주세요.';
  if (err.status === 429) return '코드를 너무 많이 틀렸어요. 15분 뒤에 다시 시도해 주세요.';
  if (err.status === 404) return '이 주소에 연결된 여행이 없어요. 주소를 확인해 주세요.';
  if (err.kind === 'network') return '서버에 연결할 수 없어요. 인터넷 연결을 확인해 주세요.';
  if (err.kind === 'auth') return '코드가 맞지 않아요.';
  return err.message;
}

/** 코드를 서버에 물어보고, 맞으면 이 기기에 저장한다. 틀리면 던진다. */
export async function submitAccessCode(baseUrl: string, code: string): Promise<void> {
  const settings = { baseUrl: normalizeBaseUrl(baseUrl), token: code.trim() };
  const meta = await fetchMeta(settings);
  saveSettings(settings);
  // 바로 다음 화면이 「누구세요?」다. 이 여행의 이름이 이미 와 있어야 한다 (M60).
  useServerStateStore.getState().applyMeta(meta);
}
