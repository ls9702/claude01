import { useCallback, useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { AiError } from '../../ai/aiClient';
import {
  MAX_CHAT_INPUT,
  deleteChat,
  listChats,
  loadChat,
  sendChat,
  stopChat,
  type ChatMessage,
  type ChatSummary,
} from '../../ai/chatClient';
import { buildChatContext } from '../../ai/prompts';
import { useIsDesktop } from '../../hooks/useMediaQuery';
import { rosterOf, useProfileDef, useProfileStore } from '../../profile/profile';
import { useServerStateStore } from '../../stores/serverState';
import { useUiStore } from '../../stores/uiStore';
import { useWorkspaceStore } from '../../stores/workspaceStore';
import { formatStamp } from '../../utils/time';
import ConfirmDialog from '../common/ConfirmDialog';
import Icon from '../common/Icon';
import Sheet from '../common/Sheet';
import {
  BTN_SIZE_SM,
  COMPOSER_INPUT_CLASS,
  GHOST_BUTTON_CLASS,
  ICON_BUTTON_CLASS,
  PRIMARY_BUTTON_CLASS,
  SECONDARY_BUTTON_CLASS,
  withBtnSize,
} from '../common/formStyles';
import ChatBubble, { ChatText } from './ChatBubble';

const SMALL_GHOST = withBtnSize(GHOST_BUTTON_CLASS, BTN_SIZE_SM);

/** 끊긴 답이 다 됐는지 서버에 다시 묻는 간격. */
const PENDING_POLL_MS = 3000;

/** 입력칸이 자라는 한계. */
const MAX_INPUT_PX = 128;

/** 시트를 닫았다 열어도 쓰던 질문은 남는다. 새로고침까지 버틸 값은 아니다.
    쓴 사람의 것이다 — 프로필을 바꾸면 남의 이름으로 보내질 뻔한 말이 된다. */
const drafts = new Map<string, string>();

const errorText = (err: unknown): string =>
  err instanceof Error ? err.message : '알 수 없는 오류예요';

/** 지금 쓰이고 있는 답. */
interface Live {
  text: string;
  /** 검색 중이면 그 검색어. */
  searching: string | null;
}

/**
 * AI 대화 (M58) — 한 번 묻고 끝이던 「묻기」와 「검토」가 하나의 대화가 됐다.
 *
 * 대화는 프로필마다 따로, 서버에 저장된다(`ai/chatClient`). 이 시트는 그
 * 대화를 보여 주는 창일 뿐이라 언제 닫아도 잃을 것이 없다: 답을 쓰는 중에
 * 닫으면 서버가 끝까지 쓰고, 다시 열면 이어서 보인다.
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
  const tripId = useUiStore((s) => s.activeTripId);
  const isDesktop = useIsDesktop();

  const [chats, setChats] = useState<ChatSummary[]>([]);
  const [listOpen, setListOpen] = useState(false);
  const [chatId, setChatId] = useState<string | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [live, setLive] = useState<Live | null>(null);
  const [loading, setLoading] = useState(initialMessage === undefined);
  const [error, setError] = useState<string | null>(null);
  const [text, setText] = useState(() =>
    initialMessage === undefined ? (drafts.get(profileId) ?? '') : '',
  );
  const [deleting, setDeleting] = useState<ChatSummary | null>(null);

  const inputRef = useRef<HTMLTextAreaElement | null>(null);
  const endRef = useRef<HTMLDivElement | null>(null);
  /** 흘러오는 답의 연결. 다른 대화로 옮기거나 닫으면 여기서 끊는다. */
  const stream = useRef<AbortController | null>(null);
  /** 지금 화면의 대화를 가리키는 번호 — 늦게 온 응답이 남의 대화를 덮지 못하게. */
  const view = useRef(0);

  useEffect(() => {
    if (initialMessage === undefined) drafts.set(profileId, text);
  }, [initialMessage, profileId, text]);

  /**
   * 대화 하나를 불러와 보인다. 아직 쓰는 중이면 다 될 때까지 되묻는다.
   *
   * `resuming`은 답을 받다가 끊긴 뒤다. 답은 서버에 있으므로 전파가 돌아올 때까지
   * 기다린다 — 여기서 포기하면 사람은 답이 없는 줄 알고 같은 말을 또 묻는다.
   */
  const show = useCallback(
    async (id: string, resuming = false): Promise<void> => {
      let waiting = resuming;
      stream.current?.abort();
      view.current += 1;
      const mine = view.current;
      setChatId(id);
      setListOpen(false);
      setLoading(true);
      setError(null);
      setLive(null);
      try {
        for (;;) {
          const chat = await loadChat(profileId, id).catch((err: unknown) => {
            if (waiting && err instanceof AiError && err.kind === 'network') return null;
            throw err;
          });
          if (view.current !== mine) return;
          if (chat) setMessages(chat.messages);
          setLoading(false);
          if (chat && !chat.pending) break;
          waiting = true;
          setLive({ text: '', searching: null });
          await new Promise((resolve) => setTimeout(resolve, PENDING_POLL_MS));
          if (view.current !== mine) return;
        }
        setLive(null);
      } catch (err) {
        if (view.current !== mine) return;
        setLoading(false);
        setLive(null);
        setError(errorText(err));
      }
    },
    [profileId],
  );

  const startNew = (): void => {
    stream.current?.abort();
    view.current += 1;
    setChatId(null);
    setMessages([]);
    setLive(null);
    setError(null);
    setLoading(false);
    setListOpen(false);
    inputRef.current?.focus();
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
        citations: [],
        cards: [],
        stopped: false,
      };
      setError(null);
      setLoading(false);
      setMessages((current) => (id === null ? [said] : [...current, said]));
      setLive({ text: '', searching: null });

      /** 서버가 이 질문을 받아 적었나 — 끊겼을 때 이어 볼 대화가 있는지. */
      let started: string | null = null;
      try {
        await sendChat(
          profileId,
          id,
          { text: asked, context },
          (event) => {
            if (view.current !== mine) return;
            if (event.type === 'start') {
              started = event.chat.id;
              setChatId(event.chat.id);
            } else if (event.type === 'searching') {
              setLive((current) => ({ text: current?.text ?? '', searching: event.query }));
            } else if (event.type === 'text') {
              setLive((current) => ({
                text: (current?.text ?? '') + event.text,
                searching: null,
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
    [profileId, show],
  );

  // 처음 열 때 한 번: 검토라면 바로 묻고, 아니면 마지막 대화를 편다.
  const opened = useRef(false);
  useEffect(() => {
    if (opened.current) return;
    opened.current = true;
    if (initialMessage !== undefined) void send(initialMessage, null);
    const mine = view.current;
    listChats(profileId).then(
      (rows) => {
        setChats(rows);
        if (initialMessage !== undefined || view.current !== mine) return;
        if (rows.length > 0) void show(rows[0].id);
        else setLoading(false);
      },
      (err: unknown) => {
        if (initialMessage !== undefined || view.current !== mine) return;
        setLoading(false);
        setError(errorText(err));
      },
    );
  }, [initialMessage, profileId, send, show]);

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
  }, [listOpen]);
  useEffect(() => {
    const lastIsMine = messages[messages.length - 1]?.role === 'user';
    if (atEnd.current || (lastIsMine && live?.text === '')) {
      endRef.current?.scrollIntoView({ block: 'end' });
    }
  }, [messages, live]);

  useEffect(() => {
    const node = inputRef.current;
    if (!node) return;
    node.style.height = 'auto';
    node.style.height = `${Math.min(node.scrollHeight, MAX_INPUT_PX)}px`;
  }, [text]);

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
    setDeleting(null);
    try {
      await deleteChat(profileId, chat.id);
      setChats((current) => current.filter((row) => row.id !== chat.id));
      if (chat.id === chatId) {
        view.current += 1;
        stream.current?.abort();
        setChatId(null);
        setMessages([]);
        setLive(null);
      }
    } catch (err) {
      setError(errorText(err));
    }
  };

  /** 펼칠 때마다 다시 묻는다 — 지금 쓰이고 있는 대화는 서버의 목록에 먼저 선다. */
  const toggleList = (): void => {
    setListOpen(!listOpen);
    if (!listOpen) listChats(profileId).then(setChats, () => undefined);
  };

  const empty = messages.length === 0 && live === null && !loading;

  return (
    <Sheet
      title="AI 대화"
      testId="ai-chat"
      onClose={onClose}
      footer={
        listOpen ? undefined : (
          <div className="flex items-end gap-2">
            <textarea
              ref={inputRef}
              data-testid="ai-chat-input"
              aria-label="AI에게 물어볼 말"
              rows={1}
              maxLength={MAX_CHAT_INPUT}
              value={text}
              onChange={(event) => setText(event.target.value)}
              onKeyDown={onKeyDown}
              placeholder="비 오는 날 갈 만한 곳은?"
              className={COMPOSER_INPUT_CLASS}
            />
            {live !== null && chatId !== null ? (
              <button
                type="button"
                data-testid="ai-chat-stop"
                onClick={() => void stopChat(profileId, chatId).catch(() => undefined)}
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
        {/* 긴 대화에서도 손에 닿게 위에 붙어 있다. */}
        <div className="sticky -top-1 z-10 -mx-4 -mt-1 flex items-center justify-between gap-2 border-b border-line bg-surface px-4 py-1">
          <button
            type="button"
            data-testid="ai-chat-list-toggle"
            aria-expanded={listOpen}
            onClick={toggleList}
            className={`${SMALL_GHOST} -ml-3`}
          >
            <Icon name={listOpen ? 'chevron-left' : 'clock'} size={16} />
            {listOpen ? '대화로 돌아가기' : `${me.label}의 지난 대화`}
          </button>
          <button
            type="button"
            data-testid="ai-chat-new"
            onClick={startNew}
            disabled={empty && !listOpen}
            className={`${SMALL_GHOST} -mr-3`}
          >
            <Icon name="plus" size={16} />새 대화
          </button>
        </div>

        {listOpen ? (
          chats.length === 0 ? (
            <p className="text-label font-normal text-ink-muted">아직 나눈 대화가 없어요.</p>
          ) : (
            <ul data-testid="ai-chat-list">
              {chats.map((chat) => (
                <li
                  key={chat.id}
                  data-testid="ai-chat-row"
                  className="flex items-center gap-2 border-b border-line"
                >
                  <button
                    type="button"
                    data-testid="ai-chat-open"
                    onClick={() => void show(chat.id)}
                    className="min-w-0 flex-1 py-3 text-left"
                  >
                    <span className="block truncate text-body text-ink">{chat.title}</span>
                    <span className="mt-0.5 block text-micro font-normal text-ink-muted">
                      {formatStamp(chat.updatedAt)}
                    </span>
                  </button>
                  <button
                    type="button"
                    data-testid="ai-chat-delete"
                    aria-label={`${chat.title} 삭제`}
                    onClick={() => setDeleting(chat)}
                    className={ICON_BUTTON_CLASS}
                  >
                    <Icon name="trash" size={16} />
                  </button>
                </li>
              ))}
            </ul>
          )
        ) : (
          <>
            {empty ? (
              <p
                data-testid="ai-chat-empty"
                className="text-label font-normal text-ink-muted"
              >
                지금 보는 여행과 일정을 알고 답해요. 영업시간이나 가격처럼 바뀌는 정보는 웹에서
                찾아 출처를 함께 보여줘요. 메모와 사진은 보내지 않아요.
              </p>
            ) : null}

            <ol className="space-y-5" aria-live="polite" aria-busy={live !== null}>
              {messages.map((message, index) => (
                <ChatBubble key={index} message={message} tripId={tripId} />
              ))}
              {live !== null && live.text !== '' ? (
                <li data-testid="ai-chat-live">
                  <ChatText text={live.text} />
                </li>
              ) : null}
            </ol>

            {loading || (live !== null && (live.text === '' || live.searching !== null)) ? (
              <p data-testid="ai-chat-status" className="text-label font-normal text-ink-muted">
                {loading
                  ? '불러오는 중…'
                  : live?.searching
                    ? `웹에서 「${live.searching}」 찾는 중…`
                    : '답을 쓰고 있어요…'}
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

      {deleting ? (
        <ConfirmDialog
          title="이 대화를 지울까요?"
          description={`「${deleting.title}」의 질문과 답이 모두 지워져요. 되돌릴 수 없어요.`}
          confirmLabel="지우기"
          cancelLabel="취소"
          onConfirm={() => void remove(deleting)}
          onCancel={() => setDeleting(null)}
          testId="ai-chat-delete-confirm"
        />
      ) : null}
    </Sheet>
  );
}
