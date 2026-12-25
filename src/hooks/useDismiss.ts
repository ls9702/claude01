import { useEffect, type RefObject } from 'react';
import { useLayer } from './useLayer';

/** 열려 있는 작은 창(메뉴·팝오버)은 바깥을 누르거나 「뒤로」를 누르면 닫힌다. */
export function useDismiss(
  rootRef: RefObject<HTMLElement | null>,
  open: boolean,
  setOpen: (open: false) => void,
): void {
  useLayer(() => setOpen(false), open);
  useEffect(() => {
    if (!open) return;
    const onDown = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    window.addEventListener('pointerdown', onDown);
    return () => window.removeEventListener('pointerdown', onDown);
  }, [rootRef, open, setOpen]);
}
