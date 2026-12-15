import type { CSSProperties, ReactNode } from "react";

/** The two shapes the reference uses, deliberately different per panel. */
export type DeckAvatarShape = "square" | "circle";

const AVATAR_TINTS = ["#60A5FA", "#FB923C", "#F472B6", "#C084FC", "#66FF99", "#FFE666", "#22D3EE", "#F87171"];

/** Deterministic colour from the label: the same seller keeps the same avatar colour between renders. */
export function avatarTint(seed: string): string {
  let hash = 0;
  for (let i = 0; i < seed.length; i += 1) hash = (hash * 31 + seed.charCodeAt(i)) >>> 0;
  return AVATAR_TINTS[hash % AVATAR_TINTS.length] ?? AVATAR_TINTS[0]!;
}

export interface DeckAvatarProps {
  seed: string;
  shape: DeckAvatarShape;
  /** Optional override; the deterministic tint from `seed` is the default. */
  tint?: string;
  children?: ReactNode;
  className?: string;
  style?: CSSProperties;
}

/**
 * The shared 36px avatar.
 *
 * The shape is a prop, not a panel-local class, because the reference differs per panel on purpose: the Sellers rail and
 * the Stocks settlement rail use an 8px-radius square, while Callouts and the Standings list use a circle. A single
 * component means a panel cannot quietly inherit the wrong one.
 */
export function DeckAvatar({ seed, shape, tint, children, className, style }: DeckAvatarProps) {
  const text = children ?? seed.replace(/^https?:\/\//, "").slice(0, 2).toUpperCase();
  return (
    <span
      className={`deck-avatar deck-avatar--${shape}${className ? ` ${className}` : ""}`}
      style={{ backgroundColor: tint ?? avatarTint(seed), ...style }}
      data-avatar-shape={shape}
      aria-hidden="true"
    >
      {text}
    </span>
  );
}
