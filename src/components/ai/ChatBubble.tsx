import { useMemo } from 'react';
import type { ChatMessage } from '../../ai/chatClient';
import { parseChatText, type TextSpan } from '../../ai/chatText';
import type { AiSuggestion } from '../../ai/prompts';
import { isProfileId, useProfileDef, type ProfileId } from '../../profile/profile';
import { locateCard, spotToAdd } from '../../stores/cardPlaces';
import { useWorkspaceStore } from '../../stores/workspaceStore';
import type { BoardColumn, Id } from '../../types/models';
import Avatar from '../common/Avatar';
import Icon from '../common/Icon';
import SuggestionRow, { matchColumn } from './SuggestionRow';

function Spans({ line }: { line: TextSpan[] }) {
  return line.map((span, index) =>
    span.bold ? (
      <strong key={index} className="font-semibold">
        {span.text}
      </strong>
    ) : (
      <span key={index}>{span.text}</span>
    ),
  );
}

/** 답의 본문. 흘러오는 동안에도 같은 컴포넌트가 그린다. */
export function ChatText({ text }: { text: string }) {
  const blocks = useMemo(() => parseChatText(text), [text]);
  return (
    <div className="space-y-2 break-words text-body font-normal text-ink">
      {blocks.map((block, index) => {
        if (block.kind === 'heading') {
          return (
            <p key={index} className="font-semibold">
              <Spans line={block.line} />
            </p>
          );
        }
        if (block.kind === 'paragraph') {
          return (
            <p key={index}>
              {block.lines.map((line, row) => (
                <span key={row}>
                  {row > 0 ? <br /> : null}
                  <Spans line={line} />
                </span>
              ))}
            </p>
          );
        }
        const items = block.items.map((item, row) => (
          <li key={row}>
            <Spans line={item} />
          </li>
        ));
        return block.ordered ? (
          <ol key={index} start={block.start} className="list-decimal space-y-1 pl-5">
            {items}
          </ol>
        ) : (
          <ul key={index} className="list-disc space-y-1 pl-5 marker:text-ink-faint">
            {items}
          </ul>
        );
      })}
    </div>
  );
}

/**
 * AI가 내민 카드들.
 *
 * 「추가됨」을 따로 기억하지 않고 **보드에게 묻는다**: 같은 제목의 카드가 이미
 * 있으면 담긴 것이다. 대화를 다시 열어도, 다른 기기에서 열어도 답이 같고, 같은
 * 카드를 두 번 담는 일도 없다. 이미 있는 카드에 낸 돈을 적자는 제안이면 그 금액의
 * 지출이 있는지를, 위치를 넣자는 제안이면 위치가 있는지를 묻는다.
 */
function ProposedCards({ cards, tripId }: { cards: AiSuggestion[]; tripId: Id | undefined }) {
  const workspace = useWorkspaceStore((s) => s.workspace);
  const addCard = useWorkspaceStore((s) => s.addCard);
  const addExpense = useWorkspaceStore((s) => s.addExpense);
  const trip = tripId ? workspace.trips[tripId] : undefined;
  const columns = (trip?.columnOrder ?? [])
    .map((columnId) => workspace.columns[columnId])
    .filter((column): column is BoardColumn => Boolean(column));
  const onBoard = new Map(
    columns.flatMap((column) =>
      column.cardOrder.map((id) => [workspace.cards[id]?.title.trim(), workspace.cards[id]]),
    ),
  );

  return (
    <>
      <ul className="space-y-2" data-testid="ai-chat-cards">
        {cards.map((card, index) => {
          const column = matchColumn(columns, card.columnName);
          const existing = onBoard.get(card.title);
          const { paid } = card;
          const recorded =
            !paid || existing?.expenses?.some((expense) => expense.amount === paid) === true;
          return (
            <SuggestionRow
              key={index}
              suggestion={card}
              index={index}
              column={column}
              card={existing}
              currency={trip?.currency ?? 'KRW'}
              recorded={recorded}
              onAdd={() => {
                if (!trip || !column) return;
                const cardId =
                  existing?.id ??
                  addCard(trip.id, column.id, {
                    title: card.title,
                    memo: card.memo,
                    defaultDurationMin: card.durationMin,
                    budget: card.budget,
                  });
                if (!cardId) return;
                if (paid && !recorded) addExpense(cardId, paid, '사전 결제');
                const spot = spotToAdd(workspace, card, existing?.columnId ?? column.id, existing);
                if (spot) locateCard(cardId, spot);
              }}
            />
          );
        })}
      </ul>
      {trip ? null : (
        <p className="text-micro font-normal text-ink-muted">
          여행을 먼저 고르면 보드에 담을 수 있어요.
        </p>
      )}
    </>
  );
}

/** 출처 줄에 보일 이름 — 제목이 없으면 주소에서 사이트 이름만 뗀다. */
function sourceLabel(title: string, uri: string): string {
  if (title !== uri) return title;
  try {
    return new URL(uri).hostname;
  } catch {
    return uri;
  }
}

/** 질문 하나. 내 말은 오른쪽, 일행의 말은 메모 탭처럼 얼굴과 이름을 달고 왼쪽. */
function Question({ message, me }: { message: ChatMessage; me: ProfileId }) {
  const own = message.by === null || message.by === me;
  const known = isProfileId(message.by);
  const author = useProfileDef(isProfileId(message.by) ? message.by : 'song');
  const bubble = (
    <p className="min-w-0 max-w-full whitespace-pre-wrap break-words rounded-lg bg-sunken px-3 py-2 text-body font-normal text-ink">
      {message.text}
    </p>
  );

  if (own) {
    return (
      <li data-testid="ai-chat-message" data-role="user" className="flex justify-end">
        <div className="max-w-[85%] min-w-0">{bubble}</div>
      </li>
    );
  }
  return (
    <li data-testid="ai-chat-message" data-role="user" className="flex items-end gap-1.5">
      {/* 한 줄짜리 말풍선과 같은 높이 — 얼굴이 그 줄의 가운데에 선다. */}
      <span className="flex h-10 w-[18px] shrink-0 items-center">
        <Avatar id={message.by ?? ''} size="sm" />
      </span>
      <div className="flex max-w-[85%] min-w-0 flex-col items-start">
        {known ? (
          <span
            data-testid="ai-chat-author"
            className="mb-1 max-w-full truncate text-micro text-ink-muted"
          >
            {author.label}
          </span>
        ) : null}
        {bubble}
      </div>
    </li>
  );
}

/** 대화의 한 줄 — 질문은 말풍선, 답은 말풍선 없이 본문으로. */
export default function ChatBubble({
  message,
  me,
  tripId,
}: {
  message: ChatMessage;
  me: ProfileId;
  tripId: Id | undefined;
}) {
  if (message.role === 'user') return <Question message={message} me={me} />;

  return (
    <li data-testid="ai-chat-message" data-role="assistant" className="space-y-3">
      {message.text ? <ChatText text={message.text} /> : null}
      {message.stopped ? (
        <p className="text-micro font-normal text-ink-muted">여기서 멈췄어요.</p>
      ) : null}
      {message.cards.length > 0 ? <ProposedCards cards={message.cards} tripId={tripId} /> : null}
      {message.citations.length > 0 ? (
        <div>
          <p className="text-micro text-ink-muted">출처</p>
          <ul>
            {message.citations.map((citation) => (
              <li key={citation.uri}>
                <a
                  data-testid="ai-chat-citation"
                  href={citation.uri}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex max-w-full items-center gap-1 py-2 text-micro text-ink-muted underline decoration-line underline-offset-4 hover:text-ink"
                >
                  <Icon name="link" size={16} />
                  <span className="min-w-0 truncate">
                    {sourceLabel(citation.title, citation.uri)}
                  </span>
                </a>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </li>
  );
}
