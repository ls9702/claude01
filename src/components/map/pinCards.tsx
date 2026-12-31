import {
  useEffect,
  useLayoutEffect,
  useRef,
  type ComponentPropsWithoutRef,
  type ReactNode,
} from 'react';
import { createPortal } from 'react-dom';
import { create } from 'zustand';
import { useMediaQuery } from '../../hooks/useMediaQuery';
import type { Card } from '../../types/models';
import { placeHoverPopover } from '../../utils/hoverPopover';
import { formatBudget } from '../../utils/money';
import { cardCommentCount, cardSpent } from '../../utils/spend';
import { formatDuration } from '../../utils/time';
import { HOVER_CAPABLE_QUERY } from '../common/HoverNote';
import { DIRECTIONS_LABEL, WEB_SEARCH_LABEL, webSearchUrl } from '../../map/directions';
import { CHIP_MONEY, CHIP_NEUTRAL, SECONDARY_BUTTON_CLASS } from '../common/formStyles';
import Icon from '../common/Icon';

/**
 * 핀 옆의 카드 (M69) — 마우스가 있는 화면에서 핀과 그 카드를 한자리에 둔다.
 *
 * 폰에서는 핀을 누르면 카드가 아래에서 올라온다. 엄지가 거기 있어서 좋은 자리다. 넓은
 * PC 화면에서는 같은 자리가 가장 먼 자리였다: 핀은 위에 있는데 카드는 화면 맨 아래에
 * 옆으로 길게 누웠다. 그래서 PC에서는 둘 다 핀 옆에 선다.
 *
 * - **올리면** 카드의 내용만 뜬다({@link PinHover}). 떼면 사라진다.
 * - **누르면** 버튼까지 든 카드가 뜨고({@link MapPopup}), 지도를 끌거나 확대해도 핀을
 *   따라간다.
 *
 * 핀의 이름은 층과 id다(`card:…`, `user:…`, `spot:…`). 같은 카드의 핀이 두 층에 설 수
 * 있어서 카드 id만으로는 모자란다.
 */

/** 누른 카드가 핀 옆에 서는 화면. 마우스가 있어도 좁은 창에서는 아래가 낫다. */
const BESIDE_QUERY = `${HOVER_CAPABLE_QUERY} and (min-width: 768px)`;

/** 핀의 이름 → 지금 지도에 선 그 핀. 지도는 핀을 수시로 새로 만든다. */
const pinFinders = new Map<string, () => Element | null | undefined>();

/** 카드가 열려 있는 핀들 — 이미 옆에 펼쳐진 것을 또 띄우지 않는다. */
const openPins = new Set<string>();

/** 누른 카드가 지금 핀 옆에 서는가 — 폰에서는 거짓이고, 거기서는 1.4의 모양 그대로다. */
export const useBeside = (): boolean => useMediaQuery(BESIDE_QUERY);

/** 누른 카드 안에 두면, 그 카드가 떠 있는 동안 같은 핀에 마우스 카드가 겹치지 않는다. */
export function PinOpen({ pin }: { pin: string }) {
  useLayoutEffect(() => {
    openPins.add(pin);
    hidePin();
    return () => {
      openPins.delete(pin);
    };
  }, [pin]);
  return null;
}

/** 핀을 찾는 법을 등록한다. 돌려주는 함수로 푼다. */
export function registerPin(key: string, find: () => Element | null | undefined): () => void {
  pinFinders.set(key, find);
  return () => {
    if (pinFinders.get(key) === find) pinFinders.delete(key);
  };
}

/* ------------------------------------------------------------------ *
 * 올리면 뜨는 카드
 * ------------------------------------------------------------------ */

interface Hovered {
  element: Element;
  body: ReactNode;
}

/**
 * 지도 컴포넌트의 state가 아니라 여기 따로 사는 이유: Leaflet은 다시 그릴 때마다 핀을
 * 새로 만들어서, 올릴 때마다 지도가 다시 그려지면 가리키던 핀이 커서 밑에서 사라진다.
 */
const useHovered = create<{ hovered: Hovered | null }>(() => ({ hovered: null }));

const canHover = (): boolean => window.matchMedia?.(HOVER_CAPABLE_QUERY).matches ?? false;

export function showPin(key: string, element: Element | null | undefined, body: ReactNode): void {
  if (!element || openPins.has(key) || !canHover()) return;
  useHovered.setState({ hovered: { element, body } });
}

export function hidePin(): void {
  if (useHovered.getState().hovered) useHovered.setState({ hovered: null });
}

/** 브라우저의 노란 이름표 — 우리 카드가 뜨는 화면에서는 같은 말을 두 번 하게 된다. */
export const pinTitle = (name: string): string => (canHover() ? '' : name);

/** 구글 지도의 핀에 마우스 카드를 단다. 핀을 뗄 때 돌려받은 함수를 부른다. */
export function bindPin(
  key: string,
  element: HTMLElement,
  name: string,
  body: () => ReactNode,
): () => void {
  element.setAttribute('role', 'img');
  element.setAttribute('aria-label', name);
  element.addEventListener('pointerenter', (event) => {
    // 손가락의 것도, 지도를 끌다가 스친 것도 가리킨 것이 아니다.
    if (event.pointerType !== 'touch' && event.buttons === 0) showPin(key, element, body());
  });
  element.addEventListener('pointerleave', hidePin);
  const unregister = registerPin(key, () => element);
  return () => {
    unregister();
    if (useHovered.getState().hovered?.element === element) hidePin();
  };
}

/** 가리킨 핀 옆에 뜨는 카드. 지도 탭에 하나만 둔다. */
export function PinHover() {
  const hovered = useHovered((state) => state.hovered);
  const ref = useRef<HTMLDivElement | null>(null);

  useLayoutEffect(() => {
    const node = ref.current;
    if (!hovered || !node) return;
    const { element } = hovered;
    const { left, top } = placeHoverPopover({
      anchor: element.getBoundingClientRect(),
      popover: { width: node.offsetWidth, height: node.offsetHeight },
      viewport: { width: window.innerWidth, height: window.innerHeight },
    });
    node.style.left = `${left}px`;
    node.style.top = `${top}px`;

    // 핀이 새로 만들어지거나 지도가 움직이면 「떠났다」는 신호가 오지 않는다.
    const onMove = (event: PointerEvent): void => {
      const box = element.getBoundingClientRect();
      const inside =
        event.clientX >= box.left &&
        event.clientX <= box.right &&
        event.clientY >= box.top &&
        event.clientY <= box.bottom;
      if (!inside && !(event.target instanceof Node && element.contains(event.target))) hidePin();
    };
    window.addEventListener('pointermove', onMove, true);
    window.addEventListener('pointerdown', hidePin, true);
    window.addEventListener('wheel', hidePin, { capture: true, passive: true });
    return () => {
      window.removeEventListener('pointermove', onMove, true);
      window.removeEventListener('pointerdown', hidePin, true);
      window.removeEventListener('wheel', hidePin, true);
    };
  }, [hovered]);

  useEffect(() => hidePin, []);

  if (!hovered) return null;
  return createPortal(
    <div
      ref={ref}
      data-testid="pin-hover"
      role="tooltip"
      // 유리다 — 밑에 있는 핀을 가리지도, 누르기를 막지도 않는다.
      className="pointer-events-none fixed z-[55] w-max max-w-72 space-y-2 rounded-lg border border-line bg-surface p-3 shadow-float"
    >
      {hovered.body}
    </div>,
    document.body,
  );
}

/* ------------------------------------------------------------------ *
 * 누르면 뜨는 카드
 * ------------------------------------------------------------------ */

interface MapPopupProps extends ComponentPropsWithoutRef<'div'> {
  /** 이 카드가 말하는 핀의 이름. */
  pin: string;
}

/** 폰에서는 지도 아래에, PC에서는 핀 옆에 서는 상자. 세 층의 팝업이 같이 입는다. */
export function MapPopup({ pin, className = '', children, ...rest }: MapPopupProps) {
  const beside = useBeside();
  const ref = useRef<HTMLDivElement | null>(null);

  /**
   * 열려 있는 동안 매 프레임 핀의 자리를 읽는다. 끌기·관성·확대 애니메이션·창 크기를
   * 엔진마다 다른 이벤트로 듣는 것보다 이쪽이 빠짐없고, 읽는 상자는 셋뿐이다.
   */
  useLayoutEffect(() => {
    const node = ref.current;
    if (!beside || !node) return;
    let frame = 0;
    let placed = false;
    const place = (): void => {
      frame = requestAnimationFrame(place);
      const map = node.offsetParent?.getBoundingClientRect();
      const box = pinFinders.get(pin)?.()?.getBoundingClientRect();
      if (!map) return;
      if (!box || box.width === 0) {
        // 핀이 새로 만들어지는 중이면 있던 자리에 둔다.
        if (placed) return;
        node.style.left = '8px';
        node.style.top = `${map.height - node.offsetHeight - 8}px`;
        return;
      }
      placed = true;
      const x = box.left - map.left;
      const y = box.top - map.top;
      const { left, top } = placeHoverPopover({
        anchor: { left: x, top: y, width: box.width, height: box.height },
        popover: { width: node.offsetWidth, height: node.offsetHeight },
        viewport: { width: map.width, height: map.height },
      });
      node.style.left = `${left}px`;
      node.style.top = `${top}px`;
      // 핀이 화면 밖으로 나가면 카드도 같이 나갔다가, 돌아오면 돌아온다.
      const away = x + box.width < 0 || y + box.height < 0 || x > map.width || y > map.height;
      node.style.visibility = away ? 'hidden' : '';
    };
    place();
    return () => {
      cancelAnimationFrame(frame);
      node.style.left = '';
      node.style.top = '';
      node.style.visibility = '';
    };
  }, [beside, pin]);

  return (
    <div
      ref={ref}
      data-beside={beside}
      className={[
        'absolute space-y-3 rounded-lg bg-surface/97 p-4 shadow-float',
        beside ? 'max-h-[calc(100%-1rem)] w-72 overflow-y-auto' : 'inset-x-2 bottom-2',
        className,
      ].join(' ')}
      {...rest}
    >
      <PinOpen pin={pin} />
      {children}
    </div>
  );
}

/* ------------------------------------------------------------------ *
 * 카드의 내용 — 올렸을 때도 눌렀을 때도, 두 지도에서도 같은 말을 한다
 * ------------------------------------------------------------------ */

/** 이름과 주소와 메모. */
export function CardHead({
  card,
  titleClass = 'break-words',
  withNote = true,
}: {
  card: Card;
  titleClass?: string;
  /** 폰의 아래 카드에는 메모가 없었고, 그대로 둔다. */
  withNote?: boolean;
}) {
  const address = card.location?.address;
  const note = withNote ? card.memo?.trim() : '';
  return (
    <div className="min-w-0 flex-1">
      <p className={`text-title text-ink ${titleClass}`}>{card.title}</p>
      {address ? (
        <p title={address} className="mt-1 line-clamp-2 text-label font-normal text-ink-muted">
          {address}
        </p>
      ) : null}
      {note ? (
        <p
          data-testid="pin-card-note"
          className="mt-1 line-clamp-4 whitespace-pre-line break-words text-label font-normal text-ink"
        >
          {note}
        </p>
      ) : null}
    </div>
  );
}

/** 걸리는 시간 · 예산 · 쓴 돈 · 댓글. 하나도 없으면 줄도 없다. */
export function CardChips({
  card,
  currency,
  prefix,
}: {
  card: Card;
  currency: string;
  /** 시험이 부르는 이름의 앞부분 — `gmap-popup`이면 `gmap-popup-chip-budget`. */
  prefix: string;
}) {
  const minutes = card.defaultDurationMin ?? 0;
  const spent = cardSpent(card);
  const comments = cardCommentCount(card);
  const hasBudget = typeof card.budget === 'number' && Number.isFinite(card.budget);
  if (!(minutes > 0) && !hasBudget && !(spent > 0) && !(comments > 0)) return null;
  return (
    <div className="flex flex-wrap gap-1">
      {minutes > 0 ? (
        <span data-testid={`${prefix}-chip-duration`} className={CHIP_NEUTRAL}>
          <Icon name="clock" size={16} />
          {formatDuration(minutes)}
        </span>
      ) : null}
      {hasBudget ? (
        <span data-testid={`${prefix}-chip-budget`} className={CHIP_NEUTRAL}>
          <Icon name="wallet" size={16} />
          {formatBudget(card.budget!, currency)}
        </span>
      ) : null}
      {spent > 0 ? (
        <span data-testid={`${prefix}-chip-spent`} data-spent={spent} className={CHIP_MONEY}>
          <Icon name="receipt" size={16} />
          {formatBudget(spent, currency)}
        </span>
      ) : null}
      {comments > 0 ? (
        <span data-testid={`${prefix}-chip-comments`} data-count={comments} className={CHIP_NEUTRAL}>
          <Icon name="comment" size={16} />
          {comments}
        </span>
      ) : null}
    </div>
  );
}

/** 구글로 나가는 두 문 — 검색과 길찾기. 한 줄에 나란히 서서 카드가 길어지지 않는다. */
export function PlaceLinks({
  name,
  address,
  area,
  directions,
  prefix,
}: {
  name: string;
  address: string | undefined;
  /** 여행지 이름 — 주소가 없을 때 검색어에 붙는다. */
  area: string | undefined;
  directions: string | null;
  prefix: string;
}) {
  const links = [
    { id: 'search', href: webSearchUrl(name, address, area), icon: 'search', label: WEB_SEARCH_LABEL },
    { id: 'directions', href: directions, icon: 'route', label: DIRECTIONS_LABEL },
  ] as const;
  return (
    <div className="flex gap-1">
      {links.map(({ id, href, icon, label }) =>
        href ? (
          <a
            key={id}
            data-testid={`${prefix}-${id}`}
            href={href}
            target="_blank"
            rel="noopener noreferrer"
            className={`${SECONDARY_BUTTON_CLASS} min-w-0 flex-auto whitespace-nowrap`}
          >
            <Icon name={icon} size={16} />
            {label}
          </a>
        ) : null,
      )}
    </div>
  );
}

/** 카드 핀에 올렸을 때의 내용. */
export const cardHoverBody = (card: Card, currency: string): ReactNode => (
  <>
    <CardHead card={card} />
    <CardChips card={card} currency={currency} prefix="pin-hover" />
  </>
);
