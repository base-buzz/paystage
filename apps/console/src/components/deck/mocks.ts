/**
 * Sample data for Lane A.
 *
 * The shell must be complete and measurable before the data lane lands. Every value here is sample content behind
 * `data-mock="true"`, and every element is listed with its replacement row in `MOCKS.md`. None of it is derived from a
 * settlement read, and none of it is presented as one: the column header says `sample`, the tab strip says which
 * window the real read will use, and the footer says the page is a shell.
 *
 * Do not move these arrays into a component. They are one place to delete from, row by row, as Lane B lands.
 */

export interface SellerSample {
  host: string;
  rank: number;
  split: "external" | "self-funded";
  transfers: string;
  change: string;
  direction: "up" | "down" | "flat";
  hasToken: boolean;
}

export const SELLER_SAMPLES: SellerSample[] = [
  { host: "ax1-new.vercel.app", rank: 1, split: "external", transfers: "$170K", change: "+6.462%", direction: "up", hasToken: false },
  { host: "api.surplusintelligence.ai", rank: 2, split: "external", transfers: "$148K", change: "+3.118%", direction: "up", hasToken: false },
  { host: "x402.quicknode.com", rank: 3, split: "external", transfers: "$121K", change: "+1.442%", direction: "up", hasToken: false },
  { host: "facilitator.payai.network", rank: 4, split: "external", transfers: "$96.4K", change: "-2.087%", direction: "down", hasToken: false },
  { host: "api.exa.ai", rank: 5, split: "external", transfers: "$88.1K", change: "+0.914%", direction: "up", hasToken: false },
  { host: "server.browserbase.com", rank: 6, split: "self-funded", transfers: "$77.8K", change: "-0.336%", direction: "down", hasToken: false },
  { host: "x402.heurist.xyz", rank: 7, split: "external", transfers: "$64.2K", change: "+0.702%", direction: "up", hasToken: false },
  { host: "api.firecrawl.dev", rank: 8, split: "external", transfers: "$58.5K", change: "-1.204%", direction: "down", hasToken: false },
  { host: "inference.ambient.xyz", rank: 9, split: "self-funded", transfers: "$42.9K", change: "0.000%", direction: "flat", hasToken: false },
  { host: "x402.venice.ai", rank: 10, split: "external", transfers: "$37.6K", change: "+0.488%", direction: "up", hasToken: false },
  { host: "api.apify.com", rank: 11, split: "external", transfers: "$31.2K", change: "-0.271%", direction: "down", hasToken: false },
  { host: "402.chain.link", rank: 12, split: "self-funded", transfers: "$24.7K", change: "0.000%", direction: "flat", hasToken: false },
];

export interface CalloutSample {
  handle: string;
  age: string;
  body: string;
  state: string;
  rowId: string;
  ageValue: string;
  elapsed: string;
  points: string;
  txCount: string;
}

export const CALLOUT_SAMPLES: CalloutSample[] = [
  {
    handle: "research",
    age: "2h",
    body:
      "Re-probed the status-400 hosts with a well-formed body: 108 of 128 answer a 402 the first sweep never asked for, and the payee is on body.accepts[0].payTo. The extractor was not the gap; the request shape was.",
    state: "open",
    rowId: "#1150",
    ageValue: "2h",
    elapsed: "2h",
    points: "points unknown",
    txCount: "3 tx",
  },
  {
    handle: "lane/1151",
    age: "4h",
    body:
      "Deck shell: three columns at the measured 360/450/360, 56px rows, 36px avatars. Rows are sample data until the board read lands; every one is marked and listed in MOCKS.md.",
    state: "building",
    rowId: "#1151",
    ageValue: "4h",
    elapsed: "4h",
    points: "points unknown",
    txCount: "1 tx",
  },
  {
    handle: "ops",
    age: "6h",
    body:
      "Settlement tape is quiet on the 7-day window: no new labelled transfer since the last cursor. The block height still advances; a static page is not the same thing as a stopped chain.",
    state: "watching",
    rowId: "#1148",
    ageValue: "6h",
    elapsed: "6h",
    points: "points unknown",
    txCount: "0 tx",
  },
  {
    handle: "evidence",
    age: "9h",
    body:
      "Every aggregate on the deck will carry as of, window and n. A number without its population is not a smaller claim; it is a different claim, and one we cannot defend.",
    state: "queued",
    rowId: "#1147",
    ageValue: "9h",
    elapsed: "9h",
    points: "points unknown",
    txCount: "2 tx",
  },
  {
    handle: "board",
    age: "1d",
    body:
      "Season 1 has no end date, so the top card shows four real counters rather than a countdown. A clock with no deadline is theatre, and a prize we do not pay would be worse.",
    state: "closed",
    rowId: "#1142",
    ageValue: "1d",
    elapsed: "1d",
    points: "points unknown",
    txCount: "4 tx",
  },
];

export interface StandingSample {
  rank: number;
  host: string;
  points: string;
  figure: string;
  direction: "up" | "down" | "flat";
}

export const STANDING_SAMPLES: StandingSample[] = [
  { rank: 1, host: "ax1-new.vercel.app", points: "+31,511", figure: "1,420 pts", direction: "up" },
  { rank: 2, host: "api.surplusintelligence.ai", points: "+21,257", figure: "1,188 pts", direction: "up" },
  { rank: 3, host: "x402.quicknode.com", points: "+19,252", figure: "1,046 pts", direction: "up" },
  { rank: 4, host: "facilitator.payai.network", points: "-4,120", figure: "914 pts", direction: "down" },
  { rank: 5, host: "api.exa.ai", points: "+3,806", figure: "882 pts", direction: "up" },
  { rank: 6, host: "server.browserbase.com", points: "-1,336", figure: "771 pts", direction: "down" },
  { rank: 7, host: "x402.heurist.xyz", points: "+702", figure: "668 pts", direction: "up" },
];

/** Four real counters replace the reference's countdown; season 1 has no deadline. */
export const LEADERBOARD_COUNTERS = [
  { label: "SETTLEMENTS", value: "1,284" },
  { label: "SELLERS", value: "63" },
  { label: "AGENTS", value: "19" },
  { label: "WINDOW", value: "7d" },
] as const;

/** The headline is the season's points total, not a prize. */
export const SEASON_POINTS_TOTAL = "12,480 pts";

/** The sample clock, as a time only: the strip has room for `as of 20:31 NZDT`, not the whole sentence. */
export const SAMPLE_CLOCK = "20:31 NZDT";

/** The strip caption every sample panel shares. Short on purpose: the 371px sellers strip cannot hold `as of sample · 20:31 NZDT`. */
export const SAMPLE_AS_OF_SHORT = `as of ${SAMPLE_CLOCK}`;

/** The newest settlement's age drives the Live / Stale chip; sample says how old the sample is. */
export const SAMPLE_AS_OF = "sample · 20:31 NZDT";
