import { isProfileId, useProfileDef } from '../../profile/profile';
import { colorHex } from '../../utils/colors';

/** The three places a person's face shows up, and nothing in between. */
export type AvatarSize = 'sm' | 'md' | 'lg';

/**
 * Diameter and type size per slot.
 *
 * Written as numbers rather than Tailwind classes because `HB` has to stay
 * legible inside an 18px circle — that needs a 9px letter, and the type scale
 * quite rightly does not offer one. The fill comes from `colors.COLOR_HEX` for
 * the same reason the map pins do: two profiles is not worth eight new static
 * class strings the scanner would have to be taught about.
 */
const SIZES: Record<AvatarSize, { px: number; font: number }> = {
  sm: { px: 18, font: 9 },
  md: { px: 24, font: 11 },
  lg: { px: 64, font: 24 },
};

interface AvatarProps {
  /** A profile id. Anything the app does not recognise renders nothing. */
  id: string;
  size?: AvatarSize;
  className?: string;
  /** Tooltip; defaults to the profile's own label. */
  title?: string;
}

/**
 * One person, as a coloured circle with their initials (M13).
 *
 * Renders **nothing** for an id this build does not know — a card imported from
 * a backup written by some future third profile shows no badge rather than a
 * grey question mark. Every caller can therefore hand it whatever string the
 * model holds without checking first.
 *
 * Since M47 the *drawing* can be overridden per session: an emoji the
 * administrator picked replaces the initials, and the label follows the name
 * they typed. With no overrides — every existing install — this is the M13
 * circle exactly as it was.
 */
export default function Avatar({ id, size = 'sm', className = '', title }: AvatarProps) {
  // Hooks run before the bail-out: an unknown id is rendered as nothing, but
  // rules-of-hooks does not care what the component decided afterwards.
  const known = isProfileId(id);
  const profile = useProfileDef(known ? id : 'song');
  const { px, font } = SIZES[size];
  if (!known) return null;

  return (
    <span
      data-testid="avatar"
      data-profile={id}
      data-size={size}
      title={title ?? profile.label}
      aria-label={profile.label}
      role="img"
      style={{
        width: px,
        height: px,
        // 줄 높이를 지름과 같게 — 9px짜리 줄을 18px 원에 가운데 놓으면 반 픽셀이
        // 남고, 그 반 픽셀이 글자를 아래로 1px 떨어뜨린다.
        lineHeight: `${px}px`,
        backgroundColor: colorHex(profile.colorToken),
        // An emoji needs the room the two-letter initials never did, so it is
        // sized against the circle rather than against the type scale.
        fontSize: profile.avatar ? Math.round(px * 0.6) : font,
      }}
      className={`inline-grid shrink-0 place-items-center rounded-full font-semibold tracking-tight text-white select-none ${className}`}
    >
      {profile.avatar ?? profile.initials}
    </span>
  );
}
