import type { ReactNode } from "react";

export type ColumnKind = "sellers" | "callouts" | "leaderboard";

export interface DeckTab {
  id: string;
  label: string;
  selected: boolean;
  onSelect?: () => void;
}

function Icon({ name }: { name: string }) {
  const common = {
    viewBox: "0 0 16 16",
    fill: "none",
    stroke: "currentColor",
    strokeWidth: 1.4,
    strokeLinecap: "round" as const,
    strokeLinejoin: "round" as const,
    "aria-hidden": true,
  };
  switch (name) {
    case "legend":
      return (
        <svg {...common}>
          <circle cx="8" cy="8" r="5.5" />
          <path d="M8 5v3l2 2" />
        </svg>
      );
    case "filters":
      return (
        <svg {...common}>
          <path d="M2.5 3h11L9.5 8v4l-3 1V8L2.5 3Z" />
        </svg>
      );
    case "split-down":
      return (
        <svg {...common}>
          <rect x="2.5" y="2.5" width="11" height="11" rx="1.5" />
          <path d="M2.5 8h11" />
        </svg>
      );
    case "split-right":
      return (
        <svg {...common}>
          <rect x="2.5" y="2.5" width="11" height="11" rx="1.5" />
          <path d="M8 2.5v11" />
        </svg>
      );
    case "expand":
      return (
        <svg {...common}>
          <path d="M9.5 2.5h4v4M6.5 13.5h-4v-4M13.5 2.5 9 7M2.5 13.5 7 9" />
        </svg>
      );
    case "close":
      return (
        <svg {...common}>
          <path d="m3.5 3.5 9 9M12.5 3.5l-9 9" />
        </svg>
      );
    default:
      return (
        <svg {...common}>
          <circle cx="8" cy="3.5" r="1" fill="currentColor" stroke="none" />
          <circle cx="8" cy="8" r="1" fill="currentColor" stroke="none" />
          <circle cx="8" cy="12.5" r="1" fill="currentColor" stroke="none" />
        </svg>
      );
  }
}

function Controls({ kind }: { kind: ColumnKind }) {
  const names =
    kind === "sellers"
      ? ["legend", "filters", "split-down", "split-right", "expand", "close", "kebab"]
      : kind === "callouts"
        ? ["filters", "split-down", "split-right", "expand", "close", "kebab"]
        : ["split-down", "split-right", "expand", "close", "kebab"];
  const labels: Record<string, string> = {
    legend: "Legend",
    filters: "Filters",
    "split-down": "Split down",
    "split-right": "Split right",
    expand: "Expand",
    close: "Close",
    kebab: "Pane options",
  };
  return (
    <div className="deck-controls" role="group" aria-label="Pane controls">
      {names.map((name) => (
        <button
          key={name}
          type="button"
          className="deck-control"
          aria-label={labels[name]}
          title={labels[name]}
        >
          <Icon name={name} />
        </button>
      ))}
    </div>
  );
}

export function DeckColumn({
  id,
  kind,
  ariaLabel,
  title,
  sample = false,
  tabs,
  tabRight,
  footer,
  freshness,
  mockId,
  asOf,
  asOfIso,
  windowValue,
  n,
  children,
}: {
  id?: string;
  kind: ColumnKind;
  ariaLabel: string;
  title: string;
  sample?: boolean;
  tabs: DeckTab[];
  tabRight?: ReactNode;
  footer?: ReactNode;
  freshness?: "fresh" | "stale";
  /** When the entire column's data is a mock, this is the id listed in MOCKS.md. */
  mockId?: string;
  /** NZ local time, e.g. `2026-12-07 01:00 NZDT`. */
  asOf: string;
  /** Machine-readable UTC instant for the same read. */
  asOfIso: string;
  windowValue: string;
  n: number | string;
  children: ReactNode;
}) {
  return (
    <section
      id={id}
      className={`deck-column deck-column--${kind}`}
      aria-label={ariaLabel}
      data-freshness={freshness ?? "fresh"}
      data-arena-asof={asOf}
      data-asof-iso={asOfIso}
      data-arena-n={String(n)}
      data-arena-window={windowValue}
      data-window={windowValue}
      data-mock={mockId ? "true" : undefined}
      data-mock-id={mockId}
    >
      <header className="deck-column-head">
        <button type="button" className="deck-column-title" aria-label={`${title} — change view`}>
          <span>{title}</span>
          {sample ? <span className="deck-sample">sample</span> : null}
          <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" aria-hidden="true">
            <path d="m6 4 4 4-4 4" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </button>
        <Controls kind={kind} />
      </header>

      <div className="deck-tabs" role="tablist" aria-label={`${title} views`}>
        <div className="deck-tab-list">
          {tabs.map((tab) => (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={tab.selected}
              data-active={tab.selected ? "true" : undefined}
              className="deck-tab"
              onClick={tab.onSelect}
            >
              {tab.label}
            </button>
          ))}
        </div>
        {tabRight ? <div className="deck-tab-right">{tabRight}</div> : null}
      </div>

      <div className="deck-column-body">{children}</div>

      {footer ? (
        <footer className="deck-column-foot">
          {freshness === "stale" ? <span className="deck-stale-chip">STALE</span> : null}
          <span>as of {asOf}</span>
          <span>window {windowValue}</span>
          <span>n {String(n)}</span>
          {footer}
        </footer>
      ) : null}
    </section>
  );
}
