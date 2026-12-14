import type { ReactNode } from "react";

import { DeckAvatar, avatarTint, type DeckAvatarShape } from "./DeckAvatar";

/**
 * The 56px row primitive.
 *
 * Left to right: optional 20px rank slot (leaderboard only), 36px avatar, a two-line identity stack, then a
 * right-aligned figure stack in `tabular-nums`. 20px edge padding and a 12px gap. The whole row is one hit target via
 * an absolutely positioned cover link, as the reference does — a 56px row with a small link in it is a different row.
 *
 * Sample rows carry `data-mock="true"`; the settlement rail reuses the primitive with `mock={false}` because its
 * rows are a real read, not a mock. Lane B drops the marker row by row as the sample reads land; `MOCKS.md` is the
 * manifest of what is still mocked.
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
  /** Full text for a secondary line that may truncate; omitted when the line already fits. */
  secondaryTitle?: string;
  figures: DeckFigure[];
  badge?: ReactNode;
  rank?: string;
  label?: string;
  /** Panel-specific avatar shape: Sellers and Stocks are square, Standings are circles. */
  shape?: DeckAvatarShape;
  /** True for sample rows (the default); false when the row renders a real read such as the settlement tape. */
  mock?: boolean;
}

export { avatarTint };

export function DeckRow({
  href,
  avatar,
  primary,
  secondary,
  secondaryTitle,
  figures,
  badge,
  rank,
  label,
  shape = "circle",
  mock = true,
}: DeckRowProps) {
  return (
    <li className="deck-row" data-mock={mock ? "true" : undefined} data-row-host={avatar}>
      <a className="deck-row-cover" href={href} aria-label={label ?? `${primary}${mock ? " (sample row)" : ""}`}>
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
        <span className="deck-row-primary" title={primary}>
          {primary}
        </span>
        <span className="deck-row-secondary" title={secondaryTitle}>{secondary}</span>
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
