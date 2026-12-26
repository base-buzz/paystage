import type { ReactNode } from "react";

import { Sparkline } from "./Sparkline";

import { DeckAvatar, avatarTint, type DeckAvatarShape } from "./DeckAvatar";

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
  /** When set, the primary figure is its own link (the settlement amount opens its BaseScan transaction). */
  primaryHref?: string;
  secondary: ReactNode;
  secondaryTitle?: string;
  figures: DeckFigure[];
  badge?: ReactNode;
  rank?: string;
  label?: string;
  /** External links open in a new tab; internal in-page anchors stay in the tab. */
  external?: boolean;
  /** Panel-specific avatar shape: Sellers and Stocks are square, Standings are circles. */
  shape?: DeckAvatarShape;
  /** True for Lane A sample rows; a real settlement row removes the mock marker. */
  mock?: boolean;
  /** #1098: 24 stored buckets for the row's line. Absent means the row has no series, not a flat one. */
  sparkline?: number[];
  /** The accessible label for the sparkline, when it differs from the row label. */
  sparklineLabel?: string;
  /** Whether the last 24h moved; a flat line says so instead of implying a change. */
  moved?: boolean;
}

export { avatarTint };

export function DeckRow({
  href,
  avatar,
  primary,
  primaryHref,
  secondary,
  secondaryTitle,
  figures,
  badge,
  rank,
  label,
  external = false,
  shape = "circle",
  mock = true,
  sparkline,
  sparklineLabel,
  moved = false,
}: DeckRowProps) {
  const target = external ? "_blank" : undefined;
  const rel = external ? "noopener noreferrer" : undefined;
  return (
    <li className="deck-row" data-mock={mock ? "true" : undefined} data-row-host={avatar}>
      <a className="deck-row-cover" href={href} aria-label={label ?? (mock ? `${primary} (sample row)` : primary)} target={target} rel={rel}>
        <span className="deck-sr-only">{primary}</span>
      </a>
      {rank ? <span className={`deck-rank${rank === "1" || rank === "2" || rank === "3" ? " deck-rank-top" : ""}`}>{rank}</span> : null}
      <DeckAvatar seed={avatar} shape={shape} />
      <span className="deck-row-main">
        {/*
          A host longer than the 371px row's name column truncates with an ellipsis, and the ellipsis alone hides the
          rest. The `title` is the honest half of that form: the full name is still one hover away, and the accessible
          name on the cover link already carries it in full.
        */}
        {primaryHref ? (
          <a
            className="deck-row-primary deck-row-primary-link"
            href={primaryHref}
            target={target}
            rel={rel}
            title={primary}
          >
            {primary}
          </a>
        ) : (
          <span className="deck-row-primary" title={primary}>
            {primary}
          </span>
        )}
        <span className="deck-row-secondary" title={secondaryTitle}>
          {secondary}
        </span>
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
        {sparkline ? <Sparkline values={sparkline} label={sparklineLabel ?? primary} moved={moved} /> : null}
      </span>
      {badge ? <span className="deck-badge">{badge}</span> : null}
    </li>
  );
}
