import SNAPSHOT from "@/lib/market-observatory.generated.json";
import { PROBE_SNAPSHOT_DATE } from "@/lib/board-model";

/**
 * **#1093: provenance labels for the board's figures.**
 *
 * The board publishes two populations from two different sources, plus our own probe. `title` hovers are not
 * readable by a visitor or an agent, so every numeric cell carries the source in markup and each tab prints its
 * source legend above the figures.
 *
 * The three values are deliberately a closed set. A cell drawn from a third-party report (the observatory, a census,
 * a discovery index, a sweep) is `observatory`; a cell computed from our own `events` settlement index is
 * `settlements-index`; a cell from our direct probe of a host (or a live chain read) is `probe`.
 */
export const BOARD_SOURCES = ["observatory", "settlements-index", "probe"] as const;

export type BoardSource = (typeof BOARD_SOURCES)[number];

/** The observatory's own capture date — the date the market tab's headline figure is from (`SNAPSHOT.at`). */
export const OBSERVATORY_CAPTURE_DATE = SNAPSHOT.at;

/** The board's index window: `deriveBoard` ranks and counts settlements in the last 24 hours. */
export const BOARD_INDEX_WINDOW = "last 24 hours";

/** The Arena tab's label — it names the ledger so it cannot be read as a second market ranking. */
export function arenaTabLabel(): string {
  return "Arena · our settlements index";
}

/** Market tab legend: the source above the figures, with the capture date and the two dates that apply. */
export function marketSourceLegend(listingsCapturedOn: string): string {
  return (
    `Source: observatory-reported capture, ${OBSERVATORY_CAPTURE_DATE} — ` +
    `host-listing rows from the ${listingsCapturedOn} listings snapshot; the index column is our settlements index, Base mainnet.`
  );
}

/** Arena tab legend: our own settlements index, with the window it is read over. */
export function arenaSourceLegend(): string {
  return (
    `Source: our settlements index, ${BOARD_INDEX_WINDOW} — settlement amounts and replay are our Base mainnet index; ` +
    `the block height is our live probe of Base RPC.`
  );
}

/** Probe tab legend: our direct probe, with its snapshot date, plus the index used for settlement counts. */
export function probeSourceLegend(): string {
  return (
    `Source: our probe, captured ${PROBE_SNAPSHOT_DATE} — the probed sample and its probe status; ` +
    `settlement figures are our settlements index, ${BOARD_INDEX_WINDOW}.`
  );
}
