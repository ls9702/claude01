/**
 * The app's icon set — Phosphor Icons (MIT), baked in by
 * `scripts/gen-design-assets.mjs`. No runtime dependency, no request.
 *
 * Three weights, one rule each: **bold** at 16px (it sits beside 11px semibold
 * text), **regular** at 20/24, **fill** for "this one is on" — the active tab,
 * a pressed map toggle.
 */

import { categoryGlyph, emojiArt } from '../../design/art';
import { ICON_BOLD, ICON_FILL, ICON_REGULAR, type IconName } from '../../design/icons.gen';
import { colorHex } from '../../utils/colors';
import { FLIGHT_CARD_PREFIX } from '../../utils/flights';

export type { IconName };

interface IconProps {
  name: IconName;
  /** Rendered size in px. 24 / 20 / 16 are the sanctioned steps. */
  size?: 16 | 20 | 24;
  className?: string;
  /** Accessible name; omit for decorative icons (the default). */
  label?: string;
  /** Solid variant, where the set carries one. */
  filled?: boolean;
}

/** One glyph, coloured by `currentColor`. */
export default function Icon({ name, size = 20, className = '', label, filled }: IconProps) {
  const path =
    (filled ? ICON_FILL[name] : undefined) ?? (size === 16 ? ICON_BOLD : ICON_REGULAR)[name];
  return (
    <svg
      viewBox="0 0 256 256"
      width={size}
      height={size}
      fill="currentColor"
      aria-hidden={label ? undefined : true}
      role={label ? 'img' : undefined}
      aria-label={label}
      className={`shrink-0 ${className}`}
    >
      <path d={path} />
    </svg>
  );
}

/**
 * A category's sign: white glyph on the category's own colour (map pins wear
 * the same one). `color` omitted → a neutral tile, for rows that already name
 * the colour some other way.
 *
 * The stored value is still an emoji; one this build has no glyph for is drawn
 * as the emoji itself.
 */
export function EmojiIcon({
  emoji,
  color,
  className = '',
}: {
  emoji: string;
  color?: string;
  className?: string;
}) {
  const glyph = categoryGlyph(emoji);
  return (
    <span
      aria-hidden="true"
      style={{
        fontSize: 13,
        lineHeight: 1,
        ...(color && glyph ? { backgroundColor: colorHex(color), color: '#fff' } : {}),
      }}
      className={`grid h-5 w-5 shrink-0 place-items-center rounded-xs bg-sunken text-ink-muted ${className}`}
    >
      {glyph ? (
        <svg viewBox="0 0 256 256" width={14} height={14} fill="currentColor">
          <path d={glyph} />
        </svg>
      ) : (
        emoji
      )}
    </span>
  );
}

/**
 * An emoji drawn the same on every device (Twemoji). The character itself stays
 * in the DOM, visually hidden: copy, `textContent` and the specs still see it.
 */
export function Emoji({ emoji, size = 16 }: { emoji: string; size?: number }) {
  const art = emojiArt(emoji);
  if (!art) return <span aria-hidden="true">{emoji}</span>;
  return (
    <span aria-hidden="true" className="relative inline-block shrink-0 align-[-0.2em]" style={{ width: size, height: size }}>
      <span className="sr-only">{emoji}</span>
      <svg
        viewBox="0 0 36 36"
        width={size}
        height={size}
        className="block"
        // Generated at build time from the package, never from user input.
        dangerouslySetInnerHTML={{ __html: art }}
      />
    </span>
  );
}

/** A card title; the stored `✈️` prefix of a flight is drawn as an icon. */
export function CardTitleText({ title }: { title: string }) {
  const text = title.trimStart();
  if (!text.startsWith(FLIGHT_CARD_PREFIX)) return <>{title}</>;
  return (
    <>
      <Icon name="airplane" size={16} filled className="-mt-0.5 mr-1 inline-block align-middle" />
      <span className="sr-only">{FLIGHT_CARD_PREFIX} </span>
      {text.slice(FLIGHT_CARD_PREFIX.length).trimStart()}
    </>
  );
}
