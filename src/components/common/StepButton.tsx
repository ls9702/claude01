import { useEffect, useRef } from 'react';
import { SNAP_MIN } from '../../utils/time';
import Icon from './Icon';
import { SQUARE_BUTTON_CLASS } from './formStyles';

/** 이만큼 누르고 있으면 「계속 넘기기」다. */
const HOLD_MS = 400;
const REPEAT_MS = 90;

/** 15분 단위 −/＋. 누르고 있으면 이어서 넘어간다 — 10:00에서 18:30까지 34번은 많다. */
export default function StepButton({
  label,
  sign,
  testId,
  onStep,
}: {
  label: string;
  sign: 1 | -1;
  testId: string;
  onStep: (delta: number) => void;
}) {
  const latest = useRef(onStep);
  useEffect(() => {
    latest.current = onStep;
  });
  const timer = useRef(0);
  const held = useRef(false);

  const stop = (): void => window.clearTimeout(timer.current);
  useEffect(() => stop, []);

  const repeat = (): void => {
    held.current = true;
    latest.current(sign * SNAP_MIN);
    timer.current = window.setTimeout(repeat, REPEAT_MS);
  };

  return (
    <button
      type="button"
      data-testid={testId}
      aria-label={label}
      onPointerDown={(event) => {
        if (event.button !== 0) return;
        held.current = false;
        stop();
        timer.current = window.setTimeout(repeat, HOLD_MS);
      }}
      onPointerUp={stop}
      onPointerLeave={stop}
      onPointerCancel={stop}
      onContextMenu={(event) => event.preventDefault()}
      onClick={() => {
        // 길게 눌러 이미 넘긴 손짓의 뒤끝은 한 칸 더가 아니다.
        if (!held.current) onStep(sign * SNAP_MIN);
        held.current = false;
      }}
      className={`${SQUARE_BUTTON_CLASS} touch-manipulation select-none`}
    >
      <Icon name={sign > 0 ? 'plus' : 'minus'} size={16} />
    </button>
  );
}
