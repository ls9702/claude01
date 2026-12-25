/**
 * Client for `server/ai.php` — the only door between this app and Claude (M11, M58).
 *
 * Shaped after `sync/api.ts` on purpose: same base URL, same `X-Sync-Token`,
 * same Latin-1 guard, same "every failure is one typed error with a Korean
 * message" rule. What is different is what a failure *means*: sync failing is
 * an emergency, AI failing is a shrug — so nothing here touches global state or
 * schedules a retry. The caller shows a line of text and the user moves on.
 *
 * | call                     | request                        |
 * | ------------------------ | ------------------------------ |
 * | {@link pingAi}           | `GET  <base>/ai.php?ping=1`    |
 * | {@link callAi}           | `POST <base>/ai.php`           |
 *
 * The API key is never in any of this: the server reads it from its own config.
 *
 * 서버는 업스트림의 본문을 그대로 흘리지 않고 `{text, json, citations}`로 줄여서
 * 준다 (M58). 모델을 바꾸던 날, 공급자의 응답 모양을 브라우저가 알고 있던 탓에
 * 고칠 곳이 둘이었다. 이제 그 모양은 서버만 안다.
 */

import { loadSettings, normalizeBaseUrl, isConfigured, type SyncSettings } from '../sync/settings';
import { useAiStore } from './aiSettings';

/** How long one AI request may take. Searched answers are genuinely slow. */
export const AI_TIMEOUT_MS = 95_000;

/** How long the capability ping may take. It is one tiny GET. */
export const PING_TIMEOUT_MS = 8_000;

/** The two one-shot things `ai.php` will answer. 대화는 `chatClient`의 몫이다. */
export type AiKind = 'suggest' | 'ask';

/** Why an AI call failed. */
export type AiErrorKind =
  /** The toggle is off, sync is unconfigured, or the server has no key. */
  | 'unavailable'
  /** Transport died: offline, DNS, TLS, timeout. */
  | 'network'
  /** 401 — the sync token is wrong. */
  | 'auth'
  /** 429 — the proxy's per-minute fuse blew. */
  | 'rate'
  /** 409 — 같은 대화에서 아직 앞의 답을 쓰고 있다 (M58). */
  | 'busy'
  /** Any other non-2xx, including 502 from a failed upstream call. */
  | 'server'
  /** 2xx whose body was not something we could read an answer out of. */
  | 'parse';

/** Korean, user-facing message per failure kind. */
export const AI_MESSAGES: Record<AiErrorKind, string> = {
  unavailable: 'AI 기능을 쓸 수 없어요',
  network: 'AI 서버에 연결할 수 없어요',
  auth: '접속 코드가 맞지 않아요',
  rate: '요청이 너무 많아요 — 잠시 후 다시',
  busy: '아직 앞의 답을 쓰고 있어요',
  server: 'AI 서버가 오류를 돌려줬어요',
  parse: 'AI 응답을 이해하지 못했어요',
};

/** Typed failure from {@link callAi}. */
export class AiError extends Error {
  kind: AiErrorKind;
  /** HTTP status, or `0` when the request never got a response. */
  status: number;

  constructor(kind: AiErrorKind, message: string = AI_MESSAGES[kind], status = 0) {
    super(message);
    this.name = 'AiError';
    this.kind = kind;
    this.status = status;
  }
}

/** One source the answer cites, when it searched the web. */
export interface AiCitation {
  title: string;
  uri: string;
}

/** What one AI call produced. */
export interface AiResult {
  /** The whole answer. */
  text: string;
  /** The parsed object, when a `schema` was sent. */
  json?: unknown;
  /** Cited sources; `[]` whenever the answer did not search. */
  citations: AiCitation[];
}

/** What to ask for. `schema`와 `grounding`은 함께 쓰지 않는다 — 검색이 이긴다. */
export interface AiRequest {
  prompt: string;
  /** The standing rules for this kind of answer. */
  system?: string;
  /** A JSON Schema the answer must match. */
  schema?: object;
  /** Let the model search the web. Beats `schema` if both are given. */
  grounding?: boolean;
}

/** Same guard `sync/api.ts` needs — a header value must be Latin-1. */
export const LATIN1_ONLY = /^[\u0020-\u00ff]*$/;

const endpoint = (settings: SyncSettings, query = ''): string =>
  `${normalizeBaseUrl(settings.baseUrl)}/ai.php${query}`;

function timeoutSignal(ms: number): AbortSignal | undefined {
  try {
    return AbortSignal.timeout?.(ms);
  } catch {
    return undefined;
  }
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null;

/* ------------------------------------------------------------------ *
 * Capability
 * ------------------------------------------------------------------ */

/**
 * One ping: does the server behind the sync URL have an AI key?
 *
 * **Never throws.** Any failure at all — unconfigured, offline, 401, a
 * `data.php`-only server that answers 404 for `ai.php`, an HTML error page —
 * is the same answer: no AI here. That is what makes it safe to call on every
 * app start, including on GitHub Pages where there is no server at all.
 */
export async function pingAi(
  settings: SyncSettings = loadSettings(),
): Promise<{ available: boolean }> {
  if (!isConfigured(settings) || !LATIN1_ONLY.test(settings.token)) {
    return { available: false };
  }

  try {
    const response = await fetch(endpoint(settings, '?ping=1'), {
      method: 'GET',
      headers: { 'X-Sync-Token': settings.token, Accept: 'application/json' },
      signal: timeoutSignal(PING_TIMEOUT_MS),
      cache: 'no-store',
      credentials: 'omit',
    });
    if (!response.ok) return { available: false };
    const body: unknown = await response.json();
    return { available: isRecord(body) && body.ok === true && body.ai === true };
  } catch {
    return { available: false };
  }
}

/**
 * Pings and writes the result into the store — the "one ping" of the design.
 *
 * Called on app start (post-hydration), whenever the sync settings are saved
 * or cleared, and when the toggle is switched on. Nothing else re-checks: a
 * server that gains a key mid-session is not a case worth polling for.
 */
export async function refreshAiCapability(): Promise<boolean> {
  const { available } = await pingAi();
  useAiStore.getState().setAvailable(available);
  return available;
}

/** Toggle **and** sync configured **and** a key on the server. */
export function aiEnabled(): boolean {
  const { enabled, available } = useAiStore.getState();
  return enabled && available && isConfigured();
}

/* ------------------------------------------------------------------ *
 * Reading the answer
 * ------------------------------------------------------------------ */

/** Only a real web address may become a link the user can press. */
const WEB_URI = /^https?:\/\//i;

/** `[{title, uri}]`, deduped by uri; anything that is not a web link is dropped. */
export function parseCitations(raw: unknown): AiCitation[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const citations: AiCitation[] = [];
  for (const item of raw) {
    if (!isRecord(item) || typeof item.uri !== 'string' || !WEB_URI.test(item.uri)) continue;
    if (seen.has(item.uri)) continue;
    seen.add(item.uri);
    citations.push({
      uri: item.uri,
      title: typeof item.title === 'string' && item.title.trim() ? item.title.trim() : item.uri,
    });
  }
  return citations;
}

/**
 * 2xx가 아닌 응답 → 사람이 읽을 수 있는 {@link AiError}.
 *
 * 서버의 `detail`은 이미 한국어 문장이다(키가 거절됐다, 오늘 한도를 다 썼다).
 * 그게 있으면 그대로 보여 주는 편이 「HTTP 502」보다 언제나 낫다.
 */
export async function errorFromResponse(response: Response): Promise<AiError> {
  let detail = '';
  try {
    const body: unknown = await response.json();
    if (isRecord(body) && typeof body.detail === 'string') detail = body.detail.slice(0, 200);
  } catch {
    /* body unreadable — keep the generic message */
  }
  const { status } = response;
  // 502는 우리 서버가 아니라 그 앞의 Cloudflare가 하는 말이다 — 서버가 꺼져 있다.
  if (status === 502 || (status >= 520 && status <= 530)) return new AiError('network');
  if (status === 401) return new AiError('auth', AI_MESSAGES.auth, status);
  if (status === 429) return new AiError('rate', detail || AI_MESSAGES.rate, status);
  if (status === 409) return new AiError('busy', detail || AI_MESSAGES.busy, status);
  return new AiError('server', detail || `${AI_MESSAGES.server} (HTTP ${status})`, status);
}

/**
 * Strips a ```json fence if the model wrapped its JSON in one.
 *
 * 스키마를 건 답에는 없어야 할 일이지만, 검색을 붙인 장소 답은 스키마 없이 오므로
 * 여전히 울타리를 두르고 온다 (`aiPlaces`).
 */
export function stripFences(text: string): string {
  const trimmed = text.trim();
  const fenced = /^```(?:json)?\s*\n?([\s\S]*?)\n?```$/i.exec(trimmed);
  return (fenced ? fenced[1] : trimmed).trim();
}

/* ------------------------------------------------------------------ *
 * The call
 * ------------------------------------------------------------------ */

/**
 * One round trip through the proxy.
 *
 * Guarded: it throws `AiError('unavailable')` rather than reaching the network
 * when {@link aiEnabled} is false, so a stray call from a component that
 * forgot to hide itself cannot leak a request off a GitHub Pages build.
 */
export async function callAi(kind: AiKind, request: AiRequest): Promise<AiResult> {
  if (!aiEnabled()) throw new AiError('unavailable');

  const settings = loadSettings();
  if (!LATIN1_ONLY.test(settings.token)) {
    throw new AiError('auth', '토큰에 쓸 수 없는 문자가 있어요 (영문·숫자·기호만)');
  }

  // Grounding and a schema cannot travel together — `ai.php` enforces it too,
  // but sending both would be asking the server to guess what we meant.
  const grounding = request.grounding === true;
  const body = JSON.stringify({
    kind,
    prompt: request.prompt,
    ...(request.system ? { system: request.system } : {}),
    ...(grounding ? { grounding: true } : request.schema ? { schema: request.schema } : {}),
  });

  let response: Response;
  try {
    response = await fetch(endpoint(settings), {
      method: 'POST',
      headers: {
        'X-Sync-Token': settings.token,
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body,
      signal: timeoutSignal(AI_TIMEOUT_MS),
      cache: 'no-store',
      credentials: 'omit',
    });
  } catch (err) {
    const error = new AiError('network');
    error.cause = err;
    throw error;
  }

  if (!response.ok) throw await errorFromResponse(response);

  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    throw new AiError('parse', AI_MESSAGES.parse, response.status);
  }

  const text = isRecord(payload) && typeof payload.text === 'string' ? payload.text.trim() : '';
  if (!isRecord(payload) || !text) throw new AiError('parse', AI_MESSAGES.parse, response.status);

  const result: AiResult = { text, citations: parseCitations(payload.citations) };

  // Only a schema'd call promised JSON, so only a schema'd call is held to it.
  if (request.schema && !grounding) {
    if (payload.json === undefined || payload.json === null) {
      throw new AiError('parse', AI_MESSAGES.parse, response.status);
    }
    result.json = payload.json;
  }

  return result;
}
