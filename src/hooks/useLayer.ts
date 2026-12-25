import { useEffect, useRef } from 'react';

/**
 * 화면 위에 뜬 층(시트·대화상자·메뉴)을 「뒤로」로 닫는다.
 *
 * Escape와 안드로이드의 뒤로 가기는 **맨 위 한 층**만 닫아야 한다. 층마다 따로
 * 들으면 아래층까지 같이 닫히거나, 뒤로 가기가 시트를 둔 채 탭을 옮겨 쓰던 글을
 * 버린다. 그래서 듣는 귀는 여기 하나고, 층들은 쌓이기만 한다.
 */

/** 뒤로 가기를 가로채는 브라우저 표준. 없는 브라우저(iOS)에는 뒤로 가기도 없다. */
interface Watcher {
  onclose: (() => void) | null;
  destroy: () => void;
}
declare global {
  interface Window {
    CloseWatcher?: new () => Watcher;
  }
}

const layers: Array<() => void> = [];
let watcher: Watcher | null = null;

const closeTop = (): void => layers[layers.length - 1]?.();

const onKey = (event: KeyboardEvent): void => {
  // 한글을 조합하는 중의 Escape는 입력기의 것이다.
  if (event.key !== 'Escape' || event.isComposing) return;
  event.preventDefault();
  event.stopPropagation();
  closeTop();
};

function listen(): void {
  if (layers.length === 0) {
    window.removeEventListener('keydown', onKey, true);
    watcher?.destroy();
    watcher = null;
    return;
  }
  window.addEventListener('keydown', onKey, true);
  if (watcher || !window.CloseWatcher) return;
  watcher = new window.CloseWatcher();
  watcher.onclose = () => {
    // 한 번 쓰면 끝나는 물건이라, 아직 층이 남았으면 새로 세운다.
    watcher = null;
    closeTop();
    listen();
  };
}

export function useLayer(onClose: () => void, open = true): void {
  const latest = useRef(onClose);
  useEffect(() => {
    latest.current = onClose;
  });

  useEffect(() => {
    if (!open) return;
    const layer = (): void => latest.current();
    layers.push(layer);
    listen();
    return () => {
      layers.splice(layers.indexOf(layer), 1);
      listen();
    };
  }, [open]);
}
