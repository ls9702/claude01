import { useCallback, useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { flushSync } from 'react-dom';
import { AiError } from '../../ai/aiClient';
import {
  MAX_CHAT_INPUT,
  TOGETHER,
  deleteChat,
  listChats,
  loadChat,
  renameChat,
  sendChat,
  shareChat,
  stopChat,
  type ChatMessage,
  type ChatSeat,
  type ChatSummary,
} from '../../ai/chatClient';
import { buildChatContext } from '../../ai/prompts';
import { useLayer } from '../../hooks/useLayer';
import { useIsDesktop } from '../../hooks/useMediaQuery';
import {
  isProfileId,
  rosterOf,
  useProfileDef,
  useProfileDefs,
  useProfileStore,
} from '../../profile/profile';
import { useServerStateStore } from '../../stores/serverState';
import { useUiStore } from '../../stores/uiStore';
import { useWorkspaceStore } from '../../stores/workspaceStore';
import ConfirmDialog from '../common/ConfirmDialog';
import Icon from '../common/Icon';
import Segmented from '../common/Segmented';
import Sheet from '../common/Sheet';
import {
  BTN_SIZE_SM,
  COMPOSER_INPUT_CLASS,
  GHOST_BUTTON_CLASS,
  PRIMARY_BUTTON_CLASS,
  SECONDARY_BUTTON_CLASS,
  withBtnSize,
} from '../common/formStyles';
import ChatBubble, { ChatText } from './ChatBubble';
import ChatList from './ChatList';

const SMALL_GHOST = withBtnSize(GHOST_BUTTON_CLASS, BTN_SIZE_SM);

/** 서버에 다시 묻는 간격 — 끊긴 답이 다 됐는지, 함께 묻는 대화에 새 말이 왔는지. */
const POLL_MS = 3000;

/** 입력칸이 자라는 한계. */
const MAX_INPUT_PX = 128;

/** 시트를 닫았다 열어도 쓰던 질문은 남는다. 새로고침까지 버틸 값은 아니다.
    쓴 사람과 자리의 것이다 — 섞이면 남의 이름으로, 또는 모두에게 보내질 뻔한 말이 된다. */
const drafts = new Map<string, string>();
const draftKey = (profileId: string, seat: ChatSeat): string => `${profileId}/${seat}`;

/** 앱을 켜 둔 동안은 마지막에 고른 쪽에서 연다. */
let lastTogether = false;

const errorText = (err: unknown): string =>
  err instanceof Error ? err.message : '알 수 없는 오류예요';

/** 지금 쓰이고 있는 답. */
interface Live {
  text: string;
  /** 검색 중이면 그 검색어. */
  searching: string | null;
  /** 이 시트로 흘러오고 있는가. */
  here: boolean;
}

/** 서버가 쓰고 있지만 여기로는 흘러오지 않는 답 — 연결이 끊겼거나 옆 사람이 물었다. */
const ELSEWHERE: Live = { text: '', searching: null, here: false };

/** 다시 읽은 것이 그대로면 있던 것을 돌려준다 — 그러면 화면을 다시 그리지 않는다. */
const unlessSame =
  <T,>(next: T) =>
  (current: T): T =>
    JSON.stringify(next) === JSON.stringify(current) ? current : next;

/** 켜져 있는 동안 몇 초마다 부른다. 화면이 가려져 있으면 쉰다. */
function usePoll(on: boolean, ask: () => Promise<void>): void {
  const latest = useRef(ask);
  latest.current = ask;
  useEffect(() => {
    if (!on) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let over = false;
    const wait = (): void => {
      timer = setTimeout(async () => {
        if (document.visibilityState === 'visible') await latest.current();
        if (!over) wait();
      }, POLL_MS);
    };
    wait();
    return () => {
      over = true;
      clearTimeout(timer);
    };
  }, [on]);
}

/**
 * AI 대화 (M58) — 한 번 묻고 끝이던 「묻기」와 「검토」가 하나의 대화가 됐다.
 *
 * 대화는 서버에 저장된다(`ai/chatClient`). 이 시트는 그 대화를 보여 주는 창일
 * 뿐이라 언제 닫아도 잃을 것이 없다: 답을 쓰는 중에 닫으면 서버가 끝까지 쓰고,
 * 다시 열면 이어서 보인다.
 *
 * 자리는 둘이다 (M66). 「나」는 프로필마다 따로고, 「함께」는 일행이 같은 대화를 보며
 * 이어 묻는다. 어느 쪽이든 지난 대화의 목록이 먼저 열린다.
 */
export default function AiChatSheet({
  initialMessage,
  onClose,
}: {
  /** 열자마자 새 대화로 보낼 말 — 「AI 검토」가 쓴다. */
  initialMessage?: string;
  onClose: () => void;
}) {
  const profileId = useProfileStore((s) => s.profileId) ?? 'song';
  const me = useProfileDef(profileId);
  /** 혼자 가는 여행에는 함께 물을 사람이 없다. */
  const hasCompany = useProfileDefs().length > 1;
  const tripId = useUiStore((s) => s.activeTripId);
  const isDesktop = useIsDesktop();

  const [seat, setSeat] = useState<ChatSeat>(() =>
    initialMessage === undefined && hasCompany && lastTogether ? TOGETHER : profileId,
  );
  const shared = seat === TOGETHER;
  const [chats, setChats] = useState<ChatSummary[]>([]);
  /** 이 자리의 목록을 한 번은 들었는가. */
  const [listed, setListed] = useState(false);
  const [listOpen, setListOpen] = useState(initialMessage === undefined);
  const [chatId, setChatId] = useState<string | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [live, setLive] = useState<Live | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [text, setText] = useState(() =>
    initialMessage === undefined ? (drafts.get(draftKey(profileId, seat)) ?? '') : '',
  );
  const [sharing, setSharing] = useState(false);

  // 대화가 하나도 없으면 보일 목록이 없다 — 바로 새 대화를 띄운다.
  const listing = listOpen && (!listed || chats.length > 0);

  const inputRef = useRef<HTMLTextAreaElement | null>(null);
  const endRef = useRef<HTMLDivElement | null>(null);
  /** 흘러오는 답의 연결. 다른 대화로 옮기거나 닫으면 여기서 끊는다. */
  const stream = useRef<AbortController | null>(null);
  /** 지금 화면의 대화를 가리키는 번호 — 늦게 온 응답이 남의 대화를 덮지 못하게. */
  const view = useRef(0);
  /** 지금 고른 자리 — 늦게 온 목록이 다른 자리의 것을 덮지 못하게. */
  const here = useRef(seat);
  here.current = seat;

  /** 「AI 검토」의 새 대화는 쓰던 질문을 이어받지도, 덮지도 않는다. */
  const keepsDraft = useRef(initialMessage === undefined);
  useEffect(() => {
    if (keepsDraft.current) drafts.set(draftKey(profileId, seat), text);
  }, [profileId, seat, text]);

  const refresh = useCallback(async (of: ChatSeat): Promise<void> => {
    const rows = await listChats(of);
    if (here.current === of) setChats(unlessSame(rows));
  }, []);

  const openList = useCallback(
    async (of: ChatSeat): Promise<void> => {
      setListOpen(true);
      try {
        await refresh(of);
      } catch (err) {
        if (here.current === of) setError(errorText(err));
      }
      if (here.current === of) setListed(true);
    },
    [refresh],
  );

  /** 보던 대화를 놓는다. 쓰던 답은 서버가 마저 쓴다. */
  const leave = useCallback((): void => {
    stream.current?.abort();
    view.current += 1;
    setChatId(null);
    setMessages([]);
    setLive(null);
    setError(null);
    setLoading(false);
  }, []);

  /** 대화를 읽지 못했다. `waiting`이면 전파가 돌아올 때까지 조용히 기다린다. */
  const missed = useCallback(
    (id: string, err: unknown, waiting: boolean): void => {
      if (waiting && err instanceof AiError && err.kind === 'network') return;
      if (err instanceof AiError && err.status === 404) {
        // 다른 기기나 일행이 지웠다.
        leave();
        setChats((current) => current.filter((chat) => chat.id !== id));
        void openList(seat);
      }
      setLive(null);
      setError(errorText(err));
    },
    [leave, openList, seat],
  );

  /**
   * 대화 하나를 불러와 보인다. 아직 쓰는 중이면 아래의 {@link usePoll}이 되묻는다.
   *
   * `resuming`은 답을 받다가 끊긴 뒤다. 답은 서버에 있으므로 전파가 돌아올 때까지
   * 기다린다 — 여기서 포기하면 사람은 답이 없는 줄 알고 같은 말을 또 묻는다.
   */
  const show = useCallback(
    async (id: string, resuming = false): Promise<void> => {
      stream.current?.abort();
      view.current += 1;
      const mine = view.current;
      setChatId(id);
      setListOpen(false);
      setLoading(true);
      setError(null);
      setLive(resuming ? ELSEWHERE : null);
      try {
        const chat = await loadChat(seat, id);
        if (view.current !== mine) return;
        setMessages(chat.messages);
        setLive(chat.pending ? ELSEWHERE : null);
      } catch (err) {
        if (view.current !== mine) return;
        missed(id, err, resuming);
      }
      setLoading(false);
    },
    [missed, seat],
  );

  // 함께 묻는 대화는 남이 이어 쓰므로 늘, 내 대화는 다른 데서 답이 쓰이는 동안만 다시 읽는다.
  usePoll(
    chatId !== null && !listing && !loading && live?.here !== true && (shared || live !== null),
    async () => {
      if (chatId === null) return;
      const mine = view.current;
      try {
        const chat = await loadChat(seat, chatId);
        if (view.current !== mine) return;
        setMessages(unlessSame(chat.messages));
        setLive(chat.pending ? ELSEWHERE : null);
      } catch (err) {
        if (view.current === mine) missed(chatId, err, true);
      }
    },
  );
  // 목록도 같다. 빈 「함께」를 띄워 둔 사이 일행이 먼저 물으면 그 대화가 목록으로 나타난다.
  usePoll(
    listOpen
      ? shared || chats.some((chat) => chat.pending)
      : shared && chatId === null && live === null,
    () => refresh(seat).catch(() => undefined),
  );

  // 목록에서 들어온 대화의 「뒤로」는 목록이다. 거기서 한 번 더 누르면 닫힌다.
  useLayer(
    () => void openList(seat),
    initialMessage === undefined && !listing && chats.length > 0,
  );

  const startNew = (): void => {
    // 목록에는 입력칸이 없다. 그린 다음에, 같은 손짓 안에서 잡아야 키보드가 올라온다.
    flushSync(() => {
      leave();
      setListOpen(false);
    });
    inputRef.current?.focus();
  };

  const pickSeat = (next: ChatSeat): void => {
    if (next === seat) return;
    lastTogether = next === TOGETHER;
    keepsDraft.current = true;
    leave();
    setSeat(next);
    setChats([]);
    setListed(false);
    setText(drafts.get(draftKey(profileId, next)) ?? '');
    void openList(next);
  };

  const openChat = (chat: ChatSummary): void => {
    // 흘러오고 있는 답이면 끊지 않고 그대로 돌아간다.
    if (chat.id === chatId && live?.here) {
      setListOpen(false);
      return;
    }
    if (chat.id !== chatId) setMessages([]);
    atEnd.current = true;
    void show(chat.id);
  };

  const send = useCallback(
    async (question: string, id: string | null): Promise<void> => {
      const asked = question.trim();
      if (asked === '') return;
      view.current += 1;
      const mine = view.current;
      const controller = new AbortController();
      stream.current = controller;

      const { activeTripId, activeSheetId } = useUiStore.getState();
      const context = buildChatContext(
        useWorkspaceStore.getState().workspace,
        activeTripId,
        activeSheetId,
        rosterOf(useServerStateStore.getState().profiles).length,
      );
      const said: ChatMessage = {
        role: 'user',
        text: asked,
        at: Date.now(),
        by: seat === TOGETHER ? profileId : null,
        citations: [],
        cards: [],
        stopped: false,
      };
      setError(null);
      setLoading(false);
      setListOpen(false);
      setMessages((current) => (id === null ? [said] : [...current, said]));
      setLive({ text: '', searching: null, here: true });

      /** 서버가 이 질문을 받아 적었나 — 끊겼을 때 이어 볼 대화가 있는지. */
      let started: string | null = null;
      try {
        await sendChat(
          seat,
          id,
          { text: asked, context, ...(seat === TOGETHER ? { by: profileId, name: me.label } : {}) },
          (event) => {
            if (view.current !== mine) return;
            if (event.type === 'start') {
              started = event.chat.id;
              setChatId(event.chat.id);
            } else if (event.type === 'searching') {
              setLive((current) => ({
                text: current?.text ?? '',
                searching: event.query,
                here: true,
              }));
            } else if (event.type === 'text') {
              setLive((current) => ({
                text: (current?.text ?? '') + event.text,
                searching: null,
                here: true,
              }));
            } else {
              setMessages((current) => [...current, event.message]);
              setLive(null);
              setChats((current) => [
                event.chat,
                ...current.filter((chat) => chat.id !== event.chat.id),
              ]);
            }
          },
          controller.signal,
        );
      } catch (err) {
        if (view.current !== mine) return;
        if (started !== null && err instanceof AiError && err.kind === 'network') {
          // 전파가 끊긴 것이지 답이 끊긴 것이 아니다 — 서버에 남은 것을 이어 본다.
          void show(started, true);
          return;
        }
        // 보내지 못했거나 답을 받지 못한 말은 대화에 남지 않는다(서버도 같다).
        // 입력칸으로 돌려준다 — 고쳐서 다시 묻기 쉽게.
        setLive(null);
        setError(errorText(err));
        setChatId(id);
        setMessages((current) => current.slice(0, -1));
        setText((current) => (current === '' ? asked : current));
      }
    },
    [me.label, profileId, seat, show],
  );

  // 처음 열 때 한 번: 검토라면 바로 묻고, 아니면 목록을 편다.
  const opened = useRef(false);
  useEffect(() => {
    if (opened.current) return;
    opened.current = true;
    if (initialMessage !== undefined) void send(initialMessage, null);
    else void openList(seat);
  }, [initialMessage, openList, seat, send]);

  // 닫으면 귀만 닫는다 — 서버는 답을 마저 쓴다. 개발 모드의 StrictMode가 붙였다
  // 떼는 순간은 닫힘이 아니므로 다음 틱에 정말 떠났는지 보고 끊는다.
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      setTimeout(() => {
        if (mounted.current) return;
        view.current += 1;
        stream.current?.abort();
      }, 0);
    };
  }, []);

  // 바닥을 보고 있을 때만 따라 내려간다. 위로 올려 읽는 사람을 끌어내리지 않는다.
  const atEnd = useRef(true);
  useEffect(() => {
    const node = endRef.current;
    if (!node || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(
      ([entry]) => {
        atEnd.current = entry.isIntersecting;
      },
      { rootMargin: '0px 0px 96px 0px' },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [listing]);
  useEffect(() => {
    if (atEnd.current || (live?.here && live.text === '')) {
      endRef.current?.scrollIntoView({ block: 'end' });
    }
  }, [messages, live]);

  useEffect(() => {
    const node = inputRef.current;
    if (!node) return;
    node.style.height = 'auto';
    node.style.height = `${Math.min(node.scrollHeight, MAX_INPUT_PX)}px`;
  }, [listing, text]);

  const canSend = live === null && !loading && text.trim() !== '';
  const submit = (): void => {
    if (!canSend) return;
    const asked = text;
    setText('');
    void send(asked, chatId);
  };

  /** 데스크톱에서만 Enter로 보낸다. 한글 조합 중의 Enter는 보내기가 아니다 (M23). */
  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>): void => {
    if (!isDesktop || event.key !== 'Enter' || event.shiftKey) return;
    if (event.nativeEvent.isComposing || event.keyCode === 229) return;
    event.preventDefault();
    submit();
  };

  const remove = async (chat: ChatSummary): Promise<void> => {
    try {
      await deleteChat(seat, chat.id);
      setChats((current) => current.filter((row) => row.id !== chat.id));
      if (chat.id === chatId) leave();
    } catch (err) {
      setError(errorText(err));
    }
  };

  const rename = async (chat: ChatSummary, title: string): Promise<void> => {
    const saved = await renameChat(seat, chat.id, title);
    setChats((current) =>
      current.map((row) => (row.id === saved.id ? { ...row, title: saved.title } : row)),
    );
  };

  /** 보던 대화를 그대로 둔 채 자리만 「함께」로 옮긴다. */
  const share = async (): Promise<void> => {
    setSharing(false);
    if (chatId === null) return;
    const mine = view.current;
    setError(null);
    setLoading(true);
    try {
      await shareChat(profileId, chatId, me.label);
      if (view.current !== mine) return;
      lastTogether = true;
      keepsDraft.current = true;
      // 이 대화에 이어 쓰던 말도 함께 간다.
      drafts.delete(draftKey(profileId, seat));
      setText((current) => current || (drafts.get(draftKey(profileId, TOGETHER)) ?? ''));
      setSeat(TOGETHER);
      setChats([]);
      setListed(false);
    } catch (err) {
      if (view.current !== mine) return;
      setError(errorText(err));
    }
    setLoading(false);
  };

  const empty = messages.length === 0 && live === null && !loading;

  /** 옆 사람의 질문에 답이 쓰이는 중이면 그 사람. 멈추기는 물은 사람의 것이다. */
  const asker = live?.here === false ? (messages[messages.length - 1]?.by ?? null) : null;
  const othersTurn = asker !== null && asker !== profileId;
  const askerDef = useProfileDef(isProfileId(asker) ? asker : 'song');

  const status = loading
    ? '불러오는 중…'
    : live?.searching
      ? `웹에서 「${live.searching}」 찾는 중…`
      : othersTurn && isProfileId(asker)
        ? `${askerDef.label}의 질문에 답을 쓰고 있어요…`
        : '답을 쓰고 있어요…';

  return (
    <Sheet
      title="AI 대화"
      testId="ai-chat"
      onClose={onClose}
      footer={
        listing ? (
          <button
            type="button"
            data-testid="ai-chat-new"
            onClick={startNew}
            className={`${PRIMARY_BUTTON_CLASS} w-full`}
          >
            <Icon name="plus" size={16} />새 대화
          </button>
        ) : (
          <div className="flex items-end gap-2">
            <textarea
              ref={inputRef}
              data-testid="ai-chat-input"
              aria-label="AI에게 물어볼 말"
              rows={1}
              maxLength={MAX_CHAT_INPUT}
              value={text}
              onChange={(event) => {
                setText(event.target.value);
                // 쓰기 시작한 화면은 일행의 첫 대화가 와도 목록으로 넘기지 않는다.
                setListOpen(false);
              }}
              onKeyDown={onKeyDown}
              placeholder="비 오는 날 갈 만한 곳은?"
              className={COMPOSER_INPUT_CLASS}
            />
            {live !== null && chatId !== null && !othersTurn ? (
              <button
                type="button"
                data-testid="ai-chat-stop"
                onClick={() => void stopChat(seat, chatId).catch(() => undefined)}
                className={`${SECONDARY_BUTTON_CLASS} shrink-0`}
              >
                멈추기
              </button>
            ) : (
              <button
                type="button"
                data-testid="ai-chat-send"
                onClick={submit}
                disabled={!canSend}
                className={`${PRIMARY_BUTTON_CLASS} shrink-0`}
              >
                보내기
              </button>
            )}
          </div>
        )
      }
    >
      <div className="flex min-h-[50dvh] flex-col gap-4">
        {/* 긴 대화에서도 누가 보는 자리인지와 돌아갈 길이 손에 닿게 위에 붙어 있다. */}
        {hasCompany || !listing ? (
          <div
            className={`sticky -top-1 z-10 -mx-4 -mt-1 border-b border-line bg-surface px-4 pt-2 ${listing ? 'pb-2' : 'pb-1'}`}
          >
            {hasCompany ? (
              <Segmented
                value={seat}
                options={[
                  [profileId, '나', 'ai-chat-mine'],
                  [TOGETHER, '함께', 'ai-chat-together'],
                ]}
                onChange={pickSeat}
              />
            ) : null}
            {listing ? null : (
              <div className="flex items-center gap-2">
                {!listed || chats.length > 0 || chatId !== null ? (
                  <button
                    type="button"
                    data-testid="ai-chat-list-toggle"
                    onClick={() => void openList(seat)}
                    className={`${SMALL_GHOST} -ml-4`}
                  >
                    <Icon name="chevron-left" size={16} />
                    대화 목록
                  </button>
                ) : null}
                <span className="flex-1" />
                {hasCompany && !shared && chatId !== null ? (
                  <button
                    type="button"
                    data-testid="ai-chat-share"
                    onClick={() => setSharing(true)}
                    disabled={loading || live !== null}
                    className={SMALL_GHOST}
                  >
                    함께 보기
                  </button>
                ) : null}
                {empty ? null : (
                  <button
                    type="button"
                    data-testid="ai-chat-new"
                    onClick={startNew}
                    className={`${SMALL_GHOST} -mr-3`}
                  >
                    <Icon name="plus" size={16} />새 대화
                  </button>
                )}
              </div>
            )}
          </div>
        ) : null}

        {listing ? (
          listed ? (
            <ChatList
              chats={chats}
              shared={shared}
              onOpen={openChat}
              onDelete={remove}
              onRename={rename}
            />
          ) : (
            <p className="text-label font-normal text-ink-muted">불러오는 중…</p>
          )
        ) : (
          <>
            {empty ? (
              <p
                data-testid="ai-chat-empty"
                className="text-label font-normal text-ink-muted"
              >
                {shared
                  ? '일행이 같은 대화를 보면서 AI에게 이어 묻는 자리예요. 우리끼리 나누는 이야기는 메모 탭에 적어 주세요.'
                  : '지금 보는 여행과 일정을 알고 답해요. 영업시간이나 가격처럼 바뀌는 정보는 웹에서 찾아 출처를 함께 보여줘요. 메모와 사진은 보내지 않아요.'}
              </p>
            ) : null}

            <ol className="space-y-5" aria-live="polite" aria-busy={live !== null}>
              {messages.map((message, index) => (
                <ChatBubble key={index} message={message} me={profileId} tripId={tripId} />
              ))}
              {live !== null && live.text !== '' ? (
                <li data-testid="ai-chat-live">
                  <ChatText text={live.text} />
                </li>
              ) : null}
            </ol>

            {loading || (live !== null && (live.text === '' || live.searching !== null)) ? (
              <p
                data-testid="ai-chat-status"
                className="break-words text-label font-normal text-ink-muted"
              >
                {status}
              </p>
            ) : null}
          </>
        )}

        {error ? (
          <p
            data-testid="ai-chat-error"
            role="alert"
            className="flex items-start gap-2 text-label text-danger"
          >
            <Icon name="alert" size={16} className="mt-px" />
            {error}
          </p>
        ) : null}
        <div ref={endRef} aria-hidden="true" />
      </div>

      {sharing ? (
        <ConfirmDialog
          title="일행과 함께 볼까요?"
          description="일행 모두가 이 대화를 읽고 이어서 물을 수 있어요. 대화는 「나」에서 「함께」로 옮겨 가고, 다시 되돌릴 수는 없어요."
          confirmLabel="함께 보기"
          cancelLabel="취소"
          danger={false}
          onConfirm={() => void share()}
          onCancel={() => setSharing(false)}
          testId="ai-chat-share-confirm"
        />
      ) : null}
    </Sheet>
  );
}
