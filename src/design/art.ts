/**
 * 그림 찾기 — 저장된 이모지 한 글자를 **우리가 싣고 다니는 그림**으로 바꾼다.
 *
 * 데이터는 그대로다: 칸의 `icon`도, 드로우 스티커의 `emoji`도 여전히 이모지 한
 * 글자로 저장되고 동기화된다. 바뀌는 것은 그리는 순간뿐이라 옛 기기·옛 백업과
 * 섞여도 깨질 것이 없고, 여기 없는 글자는 기기의 이모지로 떨어진다.
 */

import { CATEGORY_GLYPH } from './icons.gen';
import { EMOJI_ART } from './emoji.gen';

const key = (emoji: string): string => emoji.replace(/\uFE0F/g, '').trim();

/** 동기화로 들어온 글자가 `constructor`여도 그림이 되지 않도록 자기 키만 본다. */
const own = (table: Record<string, string>, emoji: string): string | undefined =>
  Object.prototype.hasOwnProperty.call(table, key(emoji)) ? table[key(emoji)] : undefined;

/** 카테고리 글리프(256 좌표계 path), 없으면 `undefined`. */
export const categoryGlyph = (emoji: string): string | undefined => own(CATEGORY_GLYPH, emoji);

/** Twemoji 그림(36 좌표계 SVG 속), 없으면 `undefined`. */
export const emojiArt = (emoji: string): string | undefined => own(EMOJI_ART, emoji);

const escapeText = (value: string): string =>
  value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** 지도 핀 안에 들어갈 이모지 그림 — Leaflet은 문자열을, 구글은 `innerHTML`을 받는다. */
export const emojiHtml = (emoji: string, px: number): string => {
  const art = emojiArt(emoji);
  return art
    ? `<svg viewBox="0 0 36 36" width="${px}" height="${px}" aria-hidden="true" style="display:block">${art}</svg>`
    : `<span style="font-size:${px - 1}px;line-height:1">${escapeText(emoji)}</span>`;
};

/**
 * 카드 핀의 겉모양 — 보드 머리글의 **그 표지판**이 지도 위에 선 것이다.
 *
 * 30px 상자와 6px 꼬리는 M3 물방울의 치수 그대로라 앵커(15, 36)를 건드리지 않는다.
 */
export const signPinCss = (hex: string, dimmed: boolean): string =>
  [
    'position:relative',
    'box-sizing:border-box',
    'width:30px',
    'height:30px',
    `background:${hex}`,
    'border:2px solid #fff',
    'border-radius:8px',
    'box-shadow:0 1px 4px rgba(28,25,23,0.4)',
    'display:flex',
    'align-items:center',
    'justify-content:center',
    'color:#fff',
    'cursor:pointer',
    dimmed ? 'opacity:0.35' : '',
  ]
    .filter(Boolean)
    .join(';');

/** 흰 글리프 하나 — 모르는 아이콘이면 이모지 그대로. */
export const glyphHtml = (icon: string, px: number): string => {
  const path = categoryGlyph(icon);
  return path
    ? `<svg viewBox="0 0 256 256" width="${px}" height="${px}" fill="currentColor" aria-hidden="true" style="position:relative;display:block"><path d="${path}"/></svg>`
    : `<span style="position:relative;font-size:${px - 3}px;line-height:1">${escapeText(icon)}</span>`;
};

/** 핀의 속 — 꼬리와 흰 글리프(모르는 아이콘이면 이모지 그대로). */
export const signPinInner = (hex: string, icon: string): string =>
  `<span style="position:absolute;left:50%;bottom:-6px;width:9px;height:9px;margin-left:-4.5px;box-sizing:border-box;` +
  `background:${hex};border:solid #fff;border-width:0 2px 2px 0;border-bottom-right-radius:2px;transform:rotate(45deg)"></span>` +
  glyphHtml(icon, 18);
