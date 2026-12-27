/**
 * **What networks each published market figure covers (#690).**
 *
 * The observatory's 7-day figure is **source-reported, chain undocumented**: the source's own sentence for
 * its income number is "income is all USDC received by its payout address on Base, whatever the source"
 * (`https://logicnodes.io/observatory`, read 2026-12-12), but `transfers7d`'s event and chain are not
 * documented (R256). R452 found four of the 681 tail payees at `transfers7d` 0 with a USDC receipt on
 * Arbitrum or Optimism, so the old cross-chain label was contradicted; R272/R282 also found the field
 * ≈8.5× the Base count, so it is not a Base-only or chain-complete market total either.
 *
 * The rule this module encodes: **derive the coverage from the committed bytes; never assume Base or a complete
 * chain set.**
 *
 *  - The observatory total derives `source-reported` from `income7dUsd.definitions.transfers7d` in the
 *    committed snapshot. No chain split is published, so `networks` is `null` — the model refuses to
 *    invent `["Base"]` or any other set from a field the source does not scope.
 *  - The x402 share derives `base-only` from `asset.network` in the committed measurement (#683 was
 *    measured on Base, and its copy must say so).
 *  - A seller row derives its coverage from the `networks` array the listings capture carries. That is
 *    what the seller **advertises**, not the chain the transfers landed on; the copy says so.
 *  - Anything the capture does not state is `unstated`, with a reason — never a guess.
 *
 * The per-chain split is a separate question. The observatory publishes one chain-blind total and no
 * split, so `observatorySplit()` reports `not-derivable` with the reason. The only measured split in
 * committed bytes is the 24-hour top-20 probe written up in `docs/research/r57-chain-coverage.md`; it
 * is quoted beside the total as a separate measurement, never as the total's decomposition.
 *
 * Pure: no network, no clock, no React.
 */
import OBSERVATORY from "@/lib/market-observatory.generated.json";
import SHARE from "@/lib/x402-share.generated.json";
import { PAYTO_REVENUE_THIRD_ADDRESS } from "@/lib/sponsor-concentration";
import { TRANSFERS_DEFINITION_CORE } from "@/lib/transfers-index";

/** The source's own sentence for its 7-day income figure (read 2026-12-12, R256 / R452). */
export const OBSERVATORY_INCOME_SOURCE_SENTENCE =
  "income is all USDC received by its payout address on Base, whatever the source";
export const OBSERVATORY_DEFINITION_URL = "https://logicnodes.io/observatory";
export const OBSERVATORY_DEFINITION_READ_ON = "2026-12-12";

/** Chains the 2026-12-17 R452 read of Arbitrum, Polygon and Optimism did not cover. */
export const OBSERVATORY_UNREAD_CHAINS = ["Ethereum", "eip155:5042", "eip155:4663", "Solana"] as const;
export const OBSERVATORY_UNREAD_CHAINS_LABEL = "Ethereum, eip155:5042, eip155:4663 and Solana";

/**
 * The one sentence the market and chain-split panels print beside the observatory's 7-day field: what
 * the source says, what it does not say about `transfers7d`, the four zero cases that contradicted the
 * old label, and the chains R452 did not read. Never the retired cross-chain phrase, and never a Base-only market claim.
 */
export const OBSERVATORY_TRANSFERS7D_NOTE =
  `The source's own sentence for its 7-day income figure is "${OBSERVATORY_INCOME_SOURCE_SENTENCE}" ` +
  `(${OBSERVATORY_DEFINITION_URL}, read ${OBSERVATORY_DEFINITION_READ_ON}). The source does not document the event or chain of ` +
  `transfers7d: the field is source-reported, chain undocumented, and neither a Base-only nor a chain-complete market total. ` +
  `A 2026-12-17 read of Arbitrum, Polygon and Optimism found 4 of the 681 tail payees the field reports at 0 with a USDC receipt ` +
  `on Arbitrum or Optimism; the unread chains are ${OBSERVATORY_UNREAD_CHAINS_LABEL}. ` +
  `For a host with a multi-chain payee set the count is across the shared payee set, not Base: bitrefill's report is ` +
  `1,644 transfers / $146,430.61 against 138 transfers / $16,988.42 measured on Base for the same set (R730, 2026-12-21). ` +
  TRANSFERS_DEFINITION_CORE;

export type CoverageKind = "base-only" | "multi-chain" | "source-reported" | "unstated";

export interface NetworkCoverage {
  kind: CoverageKind;
  /** The label a reader sees: "Base only", "multi-chain: Base, Solana", "source-reported, chain undocumented", "coverage unstated". */
  label: string;
  /** Named chains when the capture enumerates them; `null` when the field's chain scope is undocumented. */
  networks: string[] | null;
  /** One sentence saying what the label means, printed beside it. */
  statement: string;
}

/** CAIP-2 → the name a reader knows. Unknown chains keep their id rather than being guessed. */
const CHAIN_NAMES: Record<string, string> = {
  "eip155:8453": "Base",
  "eip155:84532": "Base Sepolia",
  "eip155:42161": "Arbitrum One",
  "eip155:137": "Polygon PoS",
  "eip155:10": "Optimism",
  "eip155:56": "BNB Chain",
  "eip155:43114": "Avalanche",
  "eip155:480": "World Chain",
  "eip155:196": "X Layer",
  "solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp": "Solana",
  "xrpl:0": "XRP Ledger",
  "stellar:pubnet": "Stellar",
  "algorand:wGHE2Pwdvd7S12BL5FaOP20EGYesN73k": "Algorand",
};

/** `eip155:8453` → `Base`. A chain the map does not know is shown by its CAIP-2 id, never renamed. */
export function chainName(network: string): string {
  const key = network.trim();
  return CHAIN_NAMES[key] ?? key;
}

/** The names a set of CAIP-2 ids covers, de-duplicated and stable-sorted. */
export function chainNames(networks: readonly string[]): string[] {
  const names = [...new Set(networks.map(chainName).filter((name) => name !== ""))];
  return names.sort((a, b) => a.localeCompare(b));
}

/**
 * A seller's advertised networks → its coverage label.
 *
 * This is the **advertised** set. It answers "what does this seller accept", not "which chain carried
 * the income"; the table says that distinction beside the column. An empty/absent set is `unstated`,
 * never "Base only" — most rows would then be silently wrong.
 */
export function sellerCoverage(networks: unknown): NetworkCoverage {
  if (!Array.isArray(networks) || networks.length === 0) {
    return unstated("this seller row does not record networks");
  }
  const ids = networks.filter((network): network is string => typeof network === "string" && network.trim() !== "");
  if (ids.length === 0) return unstated("this seller row does not record networks");
  const names = chainNames(ids);
  if (names.length === 1 && ids.length === 1 && ids[0] === "eip155:8453") {
    return {
      kind: "base-only",
      label: "Base only",
      networks: ["Base"],
      statement: "the only network this seller advertises is Base mainnet (eip155:8453)",
    };
  }
  return {
    kind: "multi-chain",
    label: `multi-chain: ${names.join(", ")}`,
    networks: names,
    statement:
      "the networks this seller advertises; the 7-day income figure itself is source-reported, chain undocumented",
  };
}

function unstated(reason: string): NetworkCoverage {
  return {
    kind: "unstated",
    label: "coverage unstated",
    networks: null,
    statement: `coverage unstated — ${reason}`,
  };
}

/**
 * The observatory's aggregate coverage, derived from the committed row's own definition.
 *
 * The definition of record quotes the source's Base income sentence and marks `transfers7d` as
 * source-reported, chain undocumented. `networks` stays `null` because the source publishes no
 * per-chain set. A definition that names no undocumented chain scope (including a bare "Base")
 * falls back to `unstated` rather than silently becoming a Base-only market claim.
 */
export function observatoryCoverage(definition: string | null | undefined): NetworkCoverage {
  const text = typeof definition === "string" ? definition : "";
  if (/source-reported, chain undocumented/i.test(text) && /Base/i.test(text) && /not documented|undocumented/i.test(text)) {
    return {
      kind: "source-reported",
      label: "source-reported, chain undocumented",
      networks: null,
      statement: OBSERVATORY_TRANSFERS7D_NOTE,
    };
  }
  return unstated("the committed observatory row does not state a documented network scope");
}

/** The coverage the committed x402 share actually has: `asset.network = eip155:8453` is Base only (#683). */
export function x402ShareCoverage(assetNetwork: string | null | undefined): NetworkCoverage {
  if (assetNetwork === "eip155:8453") {
    return {
      kind: "base-only",
      label: "Base only (eip155:8453)",
      networks: ["Base"],
      statement: "measured on Base USDC Transfer logs only; #683 was a Base measurement",
    };
  }
  return unstated("the committed measurement does not name eip155:8453 as its asset network");
}

/** Providers listed is a directory count: a listing is not a transfer and may advertise any network. */
export function directoryCoverage(): NetworkCoverage {
  return unstated("a listing count is not a transfer measure, and a provider may advertise any network");
}

/** Our own events index is Base mainnet only — the one figure on 402board that is Base by construction. */
export function indexPathCoverage(): NetworkCoverage {
  return {
    kind: "base-only",
    label: "Base only",
    networks: ["Base"],
    statement: "our events index records Base mainnet (eip155:8453) settlements only",
  };
}

/** intel402 route prices settle in USDC on Base; the coverage is part of the price. */
export function intel402PriceCoverage(): NetworkCoverage {
  return {
    kind: "base-only",
    label: "Base only (eip155:8453)",
    networks: ["Base"],
    statement: "each paid call is a USDC payment on Base over x402",
  };
}

/** intel402's origin/liveness counts apply no network filter, so the capture cannot state a scope. */
export function intel402OriginsCoverage(): NetworkCoverage {
  return unstated("the sweep counts catalogue origins and applies no network filter");
}

/** The split of the observatory total: only a separate probe measured one, so the capture cannot. */
export type SplitAvailability =
  | { derivable: true; note: string }
  | { derivable: false; reason: string };

export function observatorySplit(): SplitAvailability {
  return {
    derivable: false,
    reason:
      "the observatory publishes one source-reported, chain-undocumented total and no per-chain split, so this capture cannot decompose it",
  };
}

/**
 * The one measured split in committed bytes — the R57 24-hour top-20 probe.
 *
 * Source: `docs/research/r57-chain-coverage.md` (2026-12-02). Two limits are part of the figure and
 * must travel with it: it covers **the top 20 only**, and **address inflow is not x402 revenue**.
 * It is never presented as the split of the market total.
 */
export const TOP20_CHAIN_PROBE = {
  source: "docs/research/r57-chain-coverage.md",
  measuredOn: "2026-12-02",
  window: "2026-12-01T17:54Z–2026-12-02T17:54Z",
  totalUsd: 185_239.95,
  chains: [
    { name: "Solana", usd: 92_633.79, share: 0.5001 },
    { name: "Base", usd: 45_007.71, share: 0.243 },
    { name: "Arbitrum One", usd: 28_243.83, share: 0.1525 },
    { name: "Polygon PoS", usd: 19_354.62, share: 0.1045 },
  ],
  notProbed: "Lightning",
  limits: "top-20 sellers only; address inflow is not x402 revenue",
} as const;

/** The split sentence every surface prints beside the observatory total. One place, so it cannot drift. */
export function splitSentence(): string {
  const probe = TOP20_CHAIN_PROBE;
  const split = observatorySplit();
  const reason = split.derivable ? split.note : split.reason;
  const parts = probe.chains.map((chain) => `${chain.name} $${Math.round(chain.usd).toLocaleString("en-US")} (${(chain.share * 100).toFixed(1)}%)`);
  return (
    `The total's per-chain split is not derivable from this capture: ${reason}. ` +
    `A separate 24-hour probe of the top-20 sellers' payTo addresses (${probe.window.replace(/–/, "–")}) measured ` +
    `$${Math.round(probe.totalUsd).toLocaleString("en-US")} — ${parts.join(", ")}; ${probe.notProbed} was not probed. ` +
    `The probe covers the top 20 only, and address inflow is not x402 revenue. ` +
    PAYTO_REVENUE_THIRD_ADDRESS
  );
}

/**
 * Every figure this repository publishes with a coverage label. The guard fails when a registered
 * figure has no `data-network-coverage` label on its surface, so a figure added here cannot ship
 * unlabelled.
 */
export const PUBLISHED_FIGURES = [
  { id: "observatory.providers", surface: "lab", coverage: "unstated" },
  { id: "observatory.withTransfer", surface: "lab", coverage: "source-reported" },
  { id: "observatory.top10Share", surface: "lab", coverage: "source-reported" },
  { id: "observatory.income", surface: "lab", coverage: "source-reported" },
  { id: "observatory.reported", surface: "lab", coverage: "source-reported" },
  { id: "observatory.organic", surface: "lab", coverage: "source-reported" },
  { id: "x402share", surface: "lab", coverage: "base-only" },
  { id: "board.settlements", surface: "board", coverage: "source-reported" },
  { id: "board.income", surface: "board", coverage: "source-reported" },
  { id: "board.index", surface: "board", coverage: "base-only" },
  { id: "intel402.prices", surface: "intel402", coverage: "base-only" },
  { id: "intel402.origins", surface: "intel402", coverage: "unstated" },
  { id: "intel402.callers", surface: "intel402", coverage: "base-only" },
] as const;

export type PublishedFigureId = (typeof PUBLISHED_FIGURES)[number]["id"];

/** The committed snapshot the lab block renders. */
export const COMMITTED_OBSERVATORY_COVERAGE: NetworkCoverage = observatoryCoverage(
  (OBSERVATORY as { income7dUsd?: { definitions?: { transfers7d?: string } } }).income7dUsd?.definitions?.transfers7d,
);

/** The committed x402 share's coverage. */
export const COMMITTED_X402_COVERAGE: NetworkCoverage = x402ShareCoverage(
  (SHARE as { asset?: { network?: string } }).asset?.network,
);
