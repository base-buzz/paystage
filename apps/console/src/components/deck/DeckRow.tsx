import type { ReactNode } from "react";

/**
 * The 56px row primitive.
 *
 * Left to right: optional 20px rank slot (leaderboard only), 36px avatar, a two-line identity stack, then a
 * right-aligned figure stack in `tabular-nums`. 20px edge padding and a 12px gap. The whole row is one hit target via
 * an absolutely positioned cover link, as the reference does — a 56px row with a small link in it is a different row.
 *
 * Every row in this lane is sample data, so every row carries `data-mock="true"`. Lane B removes the marker row by row
 * as the real reads land; `MOCKS.md` is the manifest of what is still mocked.
 */
export interface DeckFigure {
  value: string;
  tone?: "up" | "down" | "flat";
  className?: string;
  /** A machine-checkable field name, e.g. `seller-reported-transfers-7d`. */
  figure?: string;
}

export interface DeckRowProps {
  href: string;
  avatar: string;
  primary: string;
  secondary: ReactNode;
  figures: DeckFigure[];
  badge?: ReactNode;
  rank?: string;
  label?: string;
}

const AVATAR_TINTS = ["#60A5FA", "#FB923C", "#F472B6", "#C084FC", "#66FF99", "#FFE666", "#22D3EE", "#F87171"];

/** Deterministic colour from the label: the same seller keeps the same avatar colour between renders. */
export function avatarTint(seed: string): string {
  let hash = 0;
  for (let i = 0; i < seed.length; i += 1) hash = (hash * 31 + seed.charCodeAt(i)) >>> 0;
  return AVATAR_TINTS[hash % AVATAR_TINTS.length] ?? AVATAR_TINTS[0]!;
}

export function DeckRow({ href, avatar, primary, secondary, figures, badge, rank, label }: DeckRowProps) {
  return (
    <li className="deck-row" data-mock="true" data-row-host={avatar}>
      <a className="deck-row-cover" href={href} aria-label={label ?? `${primary} (sample row)`}>
        <span className="deck-sr-only">{primary}</span>
      </a>
      {rank ? <span className={`deck-rank${rank === "1" || rank === "2" || rank === "3" ? " deck-rank-top" : ""}`}>{rank}</span> : null}
      <span className="deck-avatar" style={{ backgroundColor: avatarTint(avatar) }} aria-hidden="true">
        {avatar.replace(/^https?:\/\//, "").slice(0, 2).toUpperCase()}
      </span>
      <span className="deck-row-main">
        <span className="deck-row-primary">{primary}</span>
        <span className="deck-row-secondary">{secondary}</span>
      </span>
      <span className="deck-row-figures">
        {figures.map((figure, index) => (
          <span
            key={`${figure.value}-${index}`}
            className={`deck-figure${figure.tone ? ` deck-figure--${figure.tone}` : ""}${figure.className ? ` ${figure.className}` : ""}`}
            data-figure={figure.figure}
          >
            {figure.value}
          </span>
        ))}
      </span>
      {badge ? <span className="deck-badge">{badge}</span> : null}
    </li>
  );
}
