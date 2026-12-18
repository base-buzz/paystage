"use client";

import { useId, useState, type ReactNode } from "react";

/** The reference's measured control set, in its measured order. Our own inline SVGs — no assets from the reference. */
export type DeckControlId = "legend" | "filters" | "split-down" | "split-right" | "expand" | "close" | "kebab";

const CONTROL_LABEL: Record<DeckControlId, string> = {
  legend: "Legend",
  filters: "Filters",
  "split-down": "Split down",
  "split-right": "Split right",
  expand: "Expand",
  close: "Close",
  kebab: "Pane options",
};

/** 14px stroked glyphs drawn here, so no icon font or vendor sprite is pulled in. */
function ControlIcon({ id }: { id: DeckControlId }) {
  const common = {
    width: 14,
    height: 14,
    viewBox: "0 0 16 16",
    fill: "none",
    stroke: "currentColor",
    strokeWidth: 1.4,
    strokeLinecap: "round" as const,
    strokeLinejoin: "round" as const,
    "aria-hidden": true,
  };
  switch (id) {
    case "legend":
      return (
        <svg {...common}>
          <path d="M2.5 4.5h11M2.5 8h7M2.5 11.5h4" />
        </svg>
      );
    case "filters":
      return (
        <svg {...common}>
          <path d="M2.5 3.5h11l-4.2 5v4l-2.6-1.3V8.5z" />
        </svg>
      );
    case "split-down":
      return (
        <svg {...common}>
          <rect x="2.5" y="2.5" width="11" height="11" rx="1.5" />
          <path d="M8 2.5v11" />
        </svg>
      );
    case "split-right":
      return (
        <svg {...common}>
          <rect x="2.5" y="2.5" width="11" height="11" rx="1.5" />
          <path d="M2.5 8h11" />
        </svg>
      );
    case "expand":
      return (
        <svg {...common}>
          <path d="M6 2.5H2.5V6M10 13.5h3.5V10M13.5 6V2.5H10M2.5 10v3.5H6" />
        </svg>
      );
    case "close":
      return (
        <svg {...common}>
          <path d="M4 4l8 8M12 4l-8 8" />
        </svg>
      );
    case "kebab":
      return (
        <svg {...common}>
          <circle cx="8" cy="3.2" r="1" fill="currentColor" stroke="none" />
          <circle cx="8" cy="8" r="1" fill="currentColor" stroke="none" />
          <circle cx="8" cy="12.8" r="1" fill="currentColor" stroke="none" />
        </svg>
      );
  }
}

export interface DeckTab {
  id: string;
  label: string;
}

export interface DeckColumnProps {
  id: string;
  /** Optional in-page anchor for the nav; `data-deck-column` and styles keep the stable `id`. */
  anchorId?: string;
  title: string;
  controls: DeckControlId[];
  tabs: DeckTab[];
  defaultTab?: string;
  /** The strip's right-hand slot: window control, count chip, as-of stamp. */
  aside?: ReactNode;
  /** Lane A's `sample` chip. A panel reading real data passes false. */
  sample?: boolean;
  onTab?: (id: string) => void;
  /** A right-pointing chevron on the title is the only "more" affordance; there is no collapse chevron. */
  children: ReactNode;
}

/**
 * The shared column: 44px + 1px header, 45px tab strip, an internally scrolling body.
 *
 * The reference's chrome, not a guess: title dropdown trigger then the measured control set in the measured order,
 * 28px ghost buttons with 8px gaps, 24px tab gaps at 14/20 600, and no collapse chevron anywhere — the reference has
 * expand and close, not collapse.
 */
export function DeckColumn({ id, anchorId, title, controls, tabs, defaultTab, aside, sample = true, onTab, children }: DeckColumnProps) {
  const [active, setActive] = useState(defaultTab ?? tabs[0]?.id ?? "");
  const bodyId = `${useId()}-body`;
  const titleId = `${useId()}-title`;

  return (
    <section
      id={anchorId ?? id}
      className={`deck-column deck-column--${id}`}
      data-deck-column={id}
      data-window="7d"
      aria-labelledby={titleId}
    >
      <header className="deck-column-header">
        <button type="button" className="deck-column-title" id={titleId} data-title-trigger>
          <span>{title}</span>
          <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
            <path d="M6 3.5L10.5 8 6 12.5" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </button>
        {sample ? (
          <span className="deck-sample" data-mock="true" title="Sample layout data — the live read lands in Lane B">
            sample
          </span>
        ) : null}
        <div className="deck-column-controls">
          {controls.map((control) => (
            <button
              key={control}
              type="button"
              className={`deck-control${control === "kebab" ? " deck-control-kebab" : ""}`}
              aria-label={CONTROL_LABEL[control]}
              title={`${CONTROL_LABEL[control]} (sample chrome — Lane A renders the control set, not its menu)`}
              data-control={control}
            >
              <ControlIcon id={control} />
            </button>
          ))}
        </div>
      </header>

      <div className="deck-tabs">
        <div className="deck-tab-list" role="tablist" aria-label={`${title} views`}>
          {tabs.map((tab) => (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={active === tab.id}
              aria-controls={bodyId}
              className={`deck-tab${active === tab.id ? " deck-tab-active" : ""}`}
              onClick={() => {
                setActive(tab.id);
                onTab?.(tab.id);
              }}
            >
              {tab.label}
            </button>
          ))}
        </div>
        {aside ? <div className="deck-tab-aside">{aside}</div> : null}
      </div>

      <div className="deck-column-body" id={bodyId} role="tabpanel">
        {children}
      </div>
    </section>
  );
}
