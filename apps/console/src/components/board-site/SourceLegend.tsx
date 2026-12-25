import type { BoardSource } from "@/lib/board-source";

/**
 * **#1093: the source legend above a tab's figures.**
 *
 * Rendered above the tab's first figure, with `data-source-legend` naming the tab so the board test can walk the
 * rendered tabs and fail when one loses its legend. `data-source` on the legend is the primary source of the tab.
 */
export function SourceLegend({
  tab,
  source,
  text,
  capturedAt,
}: {
  tab: "market" | "arena" | "probe";
  source: BoardSource;
  text: string;
  capturedAt?: string | null;
}) {
  return (
    <p
      className="board-source-legend"
      data-source-legend={tab}
      data-source={source}
      data-captured-at={capturedAt}
    >
      <strong>{text}</strong>
    </p>
  );
}
