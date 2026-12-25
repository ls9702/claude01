import { useState } from 'react';
import type { TripChoice } from '../../sync/tripSubset';
import type { Id } from '../../types/models';
import Sheet from './Sheet';
import TodoCheck from './TodoCheck';
import { PRIMARY_BUTTON_CLASS, SECONDARY_BUTTON_CLASS } from './formStyles';

interface ImportTripsSheetProps {
  choices: TripChoice[];
  /** 이 기기가 서버에 이어져 있는가 — 가져온 여행이 일행에게도 보이는가. */
  shared: boolean;
  onImport: (ids: ReadonlySet<Id>) => void;
  onClose: () => void;
}

/**
 * 「어느 여행을 가져올까요?」 (M60) — 파일에 여기 없는 여행이 섞여 있을 때만 뜬다.
 *
 * 서버에 이어진 자리에서는 이미 여기 있는 여행만 골라 둔다. 가져오는 순간 일행
 * 모두에게 보이므로, 새 여행은 사람이 직접 골라야 한다. 혼자 쓰는 기기에서는
 * 되살리기가 목적이라 전부 골라 둔다.
 */
export default function ImportTripsSheet({ choices, shared, onImport, onClose }: ImportTripsSheetProps) {
  const [picked, setPicked] = useState<ReadonlySet<Id>>(
    () => new Set(choices.filter((trip) => !shared || trip.here).map((trip) => trip.id)),
  );
  const toggle = (id: Id): void =>
    setPicked((current) => {
      const next = new Set(current);
      if (!next.delete(id)) next.add(id);
      return next;
    });

  return (
    <Sheet
      title="어느 여행을 가져올까요?"
      testId="import-trips"
      onClose={onClose}
      footer={
        <div className="flex items-center gap-2">
          <button type="button" onClick={onClose} className={SECONDARY_BUTTON_CLASS}>
            취소
          </button>
          <button
            type="button"
            data-testid="import-trips-accept"
            disabled={picked.size === 0}
            onClick={() => onImport(picked)}
            className={`${PRIMARY_BUTTON_CLASS} flex-1`}
          >
            {picked.size > 0 ? `${picked.size}개 가져오기` : '가져오기'}
          </button>
        </div>
      }
    >
      {shared ? (
        <p className="mb-3 text-label font-normal text-ink-muted">
          가져온 여행은 이 주소를 쓰는 일행 모두에게 보여요. 함께 볼 여행만 고르세요.
        </p>
      ) : null}
      <ul>
        {choices.map((trip) => (
          <li key={trip.id}>
            <button
              type="button"
              data-testid="import-trip"
              role="checkbox"
              aria-checked={picked.has(trip.id)}
              onClick={() => toggle(trip.id)}
              className="flex min-h-11 w-full items-center gap-3 rounded-md py-2 text-left transition-colors duration-[140ms] ease-quick hover:bg-sunken"
            >
              <TodoCheck done={picked.has(trip.id)} />
              <span className="min-w-0 flex-1 truncate text-label text-ink">{trip.title}</span>
              <span className="shrink-0 text-micro font-normal tabular-nums text-ink-faint">
                {trip.here ? '이미 있음 · ' : ''}카드 {trip.cards}
              </span>
            </button>
          </li>
        ))}
      </ul>
    </Sheet>
  );
}
