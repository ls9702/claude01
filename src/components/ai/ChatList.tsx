import { useState } from 'react';
import { MAX_CHAT_TITLE, type ChatSummary } from '../../ai/chatClient';
import { formatStamp } from '../../utils/time';
import ConfirmDialog from '../common/ConfirmDialog';
import Icon from '../common/Icon';
import Sheet from '../common/Sheet';
import {
  INPUT_CLASS,
  LABEL_CLASS,
  PRIMARY_BUTTON_CLASS,
  TOUCH_ICON_BUTTON_CLASS,
} from '../common/formStyles';

function TitleSheet({
  title,
  onSave,
  onClose,
}: {
  title: string;
  onSave: (title: string) => Promise<void>;
  onClose: () => void;
}) {
  const [text, setText] = useState(title);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (): Promise<void> => {
    const next = text.trim();
    if (saving || next === '') return;
    setSaving(true);
    try {
      if (next !== title) await onSave(next);
      onClose();
    } catch (err) {
      setSaving(false);
      setError(err instanceof Error ? err.message : '알 수 없는 오류예요');
    }
  };

  return (
    <Sheet
      title="대화 제목"
      testId="ai-chat-title"
      onClose={onClose}
      footer={
        <button
          type="button"
          data-testid="ai-chat-title-save"
          onClick={() => void submit()}
          disabled={saving || text.trim() === ''}
          className={`w-full ${PRIMARY_BUTTON_CLASS}`}
        >
          저장
        </button>
      }
    >
      <label className={LABEL_CLASS} htmlFor="ai-chat-title-input">
        제목
      </label>
      <input
        id="ai-chat-title-input"
        data-testid="ai-chat-title-input"
        value={text}
        autoFocus
        maxLength={MAX_CHAT_TITLE}
        onChange={(event) => setText(event.target.value)}
        onKeyDown={(event) => {
          // 한글을 짓는 중의 Enter는 글자를 맺는 것이지 저장이 아니다 (M23).
          if (event.key !== 'Enter' || event.nativeEvent.isComposing || event.keyCode === 229) return;
          void submit();
        }}
        className={INPUT_CLASS}
      />
      {error ? (
        <p role="alert" data-testid="ai-chat-title-error" className="mt-2 text-label text-danger">
          {error}
        </p>
      ) : null}
    </Sheet>
  );
}

/** 지난 대화의 목록 — 열고, 제목을 바꾸고, 지운다. */
export default function ChatList({
  chats,
  shared,
  onOpen,
  onDelete,
  onRename,
}: {
  chats: ChatSummary[];
  /** 일행이 함께 보는 대화들인가. */
  shared: boolean;
  onOpen: (chat: ChatSummary) => void;
  onDelete: (chat: ChatSummary) => Promise<void>;
  onRename: (chat: ChatSummary, title: string) => Promise<void>;
}) {
  const [deleting, setDeleting] = useState<ChatSummary | null>(null);
  const [renaming, setRenaming] = useState<ChatSummary | null>(null);

  return (
    <>
      <ul data-testid="ai-chat-list">
        {chats.map((chat) => (
          <li
            key={chat.id}
            data-testid="ai-chat-row"
            className="flex items-center border-b border-line"
          >
            <button
              type="button"
              data-testid="ai-chat-open"
              onClick={() => onOpen(chat)}
              className="min-w-0 flex-1 py-3 pr-2 text-left"
            >
              <span className="block truncate text-body text-ink">{chat.title}</span>
              <span className="mt-0.5 block text-micro font-normal text-ink-muted">
                {chat.pending ? '답을 쓰고 있어요…' : formatStamp(chat.updatedAt)}
              </span>
            </button>
            <button
              type="button"
              data-testid="ai-chat-rename"
              aria-label={`${chat.title} 제목 바꾸기`}
              onClick={() => setRenaming(chat)}
              className={TOUCH_ICON_BUTTON_CLASS}
            >
              <Icon name="pencil" size={16} />
            </button>
            <button
              type="button"
              data-testid="ai-chat-delete"
              aria-label={`${chat.title} 삭제`}
              onClick={() => setDeleting(chat)}
              // 그림이 줄의 오른쪽 끝에 맞게, 누르는 자리만 밖으로 나간다.
              className={`${TOUCH_ICON_BUTTON_CLASS} -mr-3 lg:-mr-2`}
            >
              <Icon name="trash" size={16} />
            </button>
          </li>
        ))}
      </ul>

      {renaming ? (
        <TitleSheet
          title={renaming.title}
          onSave={(title) => onRename(renaming, title)}
          onClose={() => setRenaming(null)}
        />
      ) : null}
      {deleting ? (
        <ConfirmDialog
          title="이 대화를 지울까요?"
          description={
            shared
              ? `「${deleting.title}」의 질문과 답이 일행 모두에게서 지워져요. 되돌릴 수 없어요.`
              : `「${deleting.title}」의 질문과 답이 모두 지워져요. 되돌릴 수 없어요.`
          }
          confirmLabel="지우기"
          cancelLabel="취소"
          onConfirm={() => {
            setDeleting(null);
            void onDelete(deleting);
          }}
          onCancel={() => setDeleting(null)}
          testId="ai-chat-delete-confirm"
        />
      ) : null}
    </>
  );
}
