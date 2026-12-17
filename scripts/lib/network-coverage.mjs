/**
 * #690 / #1558 — the network-coverage rules, as a pure function of file contents.
 *
 * Kept out of the guard so the guard's negative cases can be tested offline with doctored copies
 * (the established pattern: `check-board-site` / `check-socrata-snapshots`). The guard reads the
 * real bytes; the test proves a missing label, a reattached "Base market", a retired "all networks"
 * label, and a missing Base sentence or unread chain each turn it red.
 */

/** Every figure id that must carry a `data-network-coverage` label, by surface. */
export const REQUIRED_FIGURES = {
  lab: [
    "observatory.providers",
    "observatory.withTransfer",
    "observatory.top10Share",
    "observatory.income",
    "observatory.reported",
    "observatory.organic",
    "x402share",
  ],
  board: ["board.settlements", "board.income", "board.index"],
  intel402: ["intel402.prices", "intel402.origins", "intel402.callers"],
};

/** The source's own sentence for its 7-day income figure (read 2026-12-12). */
export const SOURCE_SENTENCE = "income is all USDC received by its payout address on Base, whatever the source";
/** Chains the 2026-12-17 R452 read did not cover. */
export const UNREAD_CHAINS = ["Ethereum", "eip155:5042", "eip155:4663", "Solana"];
/** The retired phrase, with either spelling seen in the tree. */
export const RETIRED_ALL_NETWORKS = /all[- ]networks/i;

const LABEL_ATTRIBUTE = (id) => {
  const escaped = id.replace(/\./g, "\\.");
  // Literal markup (intel402, table headers) or a component prop (`<CoverageLabel id="...">`).
  return new RegExp(`(?:data-network-coverage|CoverageLabel\\s+id)=["']${escaped}["']`);
};

/** A figure id on a number: `data-figure="<id>"`, or the R309 shape `figureId="<id>"`. */
const FIGURE_ATTRIBUTE = /(?:data-figure|figureId)=["']([^"']+)["']/g;
const figureIdsIn = (text) => [...text.matchAll(FIGURE_ATTRIBUTE)].map((match) => match[1]);

/**
 * @param {object} files
 * @param {string} files.observatoryJson  committed generated observatory snapshot
 * @param {string} files.observatorySourceJson committed observatory source series
 * @param {string} files.x402Json         committed x402-share measurement
 * @param {string} files.networkModel     the coverage model source
 * @param {string} files.lab              the two lab components, concatenated
 * @param {string} files.board            the 402board market component
 * @param {string} files.chainSplit       the chain-split page
 * @param {string} files.intel402         every intel402 page, concatenated
 * @param {string|null} files.research   docs/research/r57-chain-coverage.md when mounted
 * @param {string} files.listings         listings.ts
 * @param {string} files.organic          market-organic.ts
 * @param {string[]} files.pricedIntel402Pages  intel402 pages that quote a price
 * @returns {string[]} problems; empty means publishable
 */
export function auditNetworkCoverage(files) {
  const problems = [];
  const fail = (message) => problems.push(message);

  for (const [name, value] of Object.entries(files)) {
    if (name === "pricedIntel402Pages") continue;
    if (name === "research" && value === null) continue;
    if (typeof value !== "string") fail(`${name} is unreadable`);
  }
  if (problems.length > 0) return problems;

  // 1. The observatory's definitions quote the source's Base sentence, mark transfers7d source-reported,
  //    chain undocumented, and never carry the retired all-networks phrase.
  const checkDefinitions = (label, definitions) => {
    if (!definitions || typeof definitions !== "object") {
      fail(`${label}: has no definitions for transfers7d/income`);
      return;
    }
    const transfers = String(definitions.transfers7d ?? "");
    const income = String(definitions.income7dUsd ?? "");
    if (RETIRED_ALL_NETWORKS.test(`${transfers} ${income}`)) {
      fail(`${label}: definitions for transfers7d/income carry the retired "all networks" wording`);
    }
    if (!transfers.toLowerCase().includes(SOURCE_SENTENCE.toLowerCase())) {
      fail(`${label}: transfers7d definition omits the source's Base sentence`);
    }
    if (!/source-reported, chain undocumented/i.test(transfers)) {
      fail(`${label}: transfers7d definition is not labelled source-reported, chain undocumented`);
    }
    if (!transfers.toLowerCase().includes("not an x402 call count")) {
      fail(`${label}: transfers7d definition omits "not an x402 call count"`);
    }
    if (!income.toLowerCase().includes(SOURCE_SENTENCE.toLowerCase())) {
      fail(`${label}: income definition omits the source's Base sentence`);
    }
  };

  let observatory;
  try {
    observatory = JSON.parse(files.observatoryJson);
  } catch {
    fail("the committed observatory snapshot is not valid JSON");
  }
  if (observatory) checkDefinitions("observatory snapshot", observatory?.income7dUsd?.definitions);

  let sourceRows = [];
  try {
    sourceRows = files.observatorySourceJson
      .trim()
      .split("\n")
      .filter((line) => line.trim() !== "")
      .map((line) => JSON.parse(line));
  } catch {
    fail("the committed observatory source series is not valid JSONL");
  }
  for (const row of sourceRows) {
    const label = `observatory source ${row?.at ?? "unknown"}`;
    checkDefinitions(label, row?.definitions);
    const prices = JSON.stringify(row?.prices ?? {});
    if (RETIRED_ALL_NETWORKS.test(prices)) {
      fail(`${label}: prices note carries the retired "all networks" wording`);
    }
  }

  // 2. The x402 share is measured on Base only, and the model derives it from the committed asset.
  let share;
  try {
    share = JSON.parse(files.x402Json);
  } catch {
    fail("the committed x402-share measurement is not valid JSON");
  }
  if (share && share?.asset?.network !== "eip155:8453") {
    fail(`the x402 share's asset network is "${share?.asset?.network}", not eip155:8453 — the Base-only label would be false`);
  }

  // 3. Every published figure has a label on its surface.
  const surfaces = { lab: files.lab, board: files.board, intel402: files.intel402 };
  for (const [surface, ids] of Object.entries(REQUIRED_FIGURES)) {
    for (const id of ids) {
      if (!LABEL_ATTRIBUTE(id).test(surfaces[surface])) {
        fail(`${surface}: figure "${id}" has no data-network-coverage label`);
      }
    }
  }

  // 3b. The figures register (#1101): every coverage figure has a data-figure placement, and
  // every data-figure on the market surfaces resolves to a register entry. intel402 is a separate
  // static app with no page data file, so it is outside the register's scanned surfaces.
  let register;
  try {
    register = JSON.parse(files.figureRegister);
  } catch {
    fail("the figures register is missing or not valid JSON — run `node scripts/gen-figure-register.mjs`");
  }
  if (register) {
    const registerIds = new Set((register.figures ?? []).map((entry) => entry.id));
    const marketSurfaces = { lab: files.lab, board: files.board };
    const placedBySurface = Object.fromEntries(
      Object.entries(marketSurfaces).map(([surface, text]) => [surface, figureIdsIn(text)]),
    );
    for (const [surface, ids] of Object.entries(REQUIRED_FIGURES)) {
      if (surface === "intel402") continue;
      for (const id of ids) {
        const matches = placedBySurface[surface].filter((placed) => placed === id || placed.startsWith(id));
        if (matches.length === 0) {
          fail(`${surface}: figure "${id}" has no data-figure placement (§#1101)`);
          continue;
        }
        for (const placed of matches) {
          if (!registerIds.has(placed)) fail(`${surface}: data-figure "${placed}" is not in the figures register`);
        }
      }
    }
    for (const [surface, placed] of Object.entries(placedBySurface)) {
      for (const id of placed) {
        if (!registerIds.has(id)) fail(`${surface}: data-figure "${id}" is not in the figures register`);
      }
    }
  }

  // 4. No surface calls the aggregate "the Base market"; the observatory total is source-reported,
  //    chain undocumented, and the x402 share is Base only.
  for (const [name, text] of Object.entries(surfaces)) {
    if (/Base market/i.test(text)) fail(`${name}: copy still says "Base market" — the aggregate is not a Base market total`);
  }
  const labCopy = `${files.lab}\n${files.networkModel}`;
  if (!/source-reported, chain undocumented/.test(labCopy)) {
    fail("lab: the observatory total is not labelled source-reported, chain undocumented");
  }
  if (!/Base only/.test(labCopy)) {
    fail("lab: the x402 share is not labelled Base only");
  }
  if (!/not derivable from this capture/.test(labCopy)) {
    fail("lab: the split paragraph does not say the per-chain split is not derivable from this capture");
  }
  if (!/split/i.test(files.lab)) {
    fail("lab: the observatory total has no split statement beside it");
  }

  // 5. The retired all-networks phrase must not return to any public surface or generated definition
  //    for transfers7d/income.
  for (const [name, text] of Object.entries({
    "network-coverage.ts": files.networkModel,
    lab: files.lab,
    board: files.board,
    "chain-split": files.chainSplit,
    "listings.ts": files.listings,
    "market-organic.ts": files.organic,
  })) {
    if (RETIRED_ALL_NETWORKS.test(text)) {
      fail(`${name}: still carries the retired "all networks" wording for transfers7d/income`);
    }
  }

  // 6. The market and chain-split panels state the source's Base sentence and the unread chains.
  if (!files.networkModel.toLowerCase().includes(SOURCE_SENTENCE.toLowerCase())) {
    fail("network-coverage.ts does not state the source's Base sentence for its 7-day income figure");
  }
  for (const chain of UNREAD_CHAINS) {
    if (!files.networkModel.includes(chain)) fail(`network-coverage.ts does not name unread chain ${chain}`);
  }
  if (!files.lab.includes("COMMITTED_OBSERVATORY_COVERAGE.statement")) {
    fail("lab: the market panel does not render the observatory network-coverage statement");
  }
  if (!files.board.includes("COMMITTED_OBSERVATORY_COVERAGE.statement")) {
    fail("board: the market panel does not render the observatory network-coverage statement");
  }
  if (!files.board.includes("OBSERVATORY_INCOME_SOURCE_SENTENCE") || !files.board.includes("OBSERVATORY_UNREAD_CHAINS_LABEL")) {
    fail("board: the market panel does not state the source's Base sentence and the unread chains");
  }
  if (!files.chainSplit.includes("OBSERVATORY_TRANSFERS7D_NOTE")) {
    fail("chain-split: the panel does not render the source's Base sentence and unread-chain note");
  }

  // 7. The split constants are the committed research bytes, not a paraphrase (when the private
  //    research tree is mounted; the public checkout carries the constants in network-coverage.ts).
  if (typeof files.research === "string") {
    for (const amount of ["92,633.79", "45,007.71", "28,243.83", "19,354.62"]) {
      if (!files.research.includes(amount)) {
        fail(`research: the R57 probe does not contain $${amount} — the split copy has drifted from its source`);
      }
    }
  }

  // 8. intel402: every page states its figure coverage, and every priced page says Base only.
  if (!Array.isArray(files.pricedIntel402Pages)) fail("pricedIntel402Pages is not a list");
  if (Array.isArray(files.pricedIntel402Pages)) {
    for (const page of files.pricedIntel402Pages) {
      if (!/Base only/.test(files.intel402)) {
        fail(`intel402: ${page} quotes a price without "Base only"`);
      }
    }
  }
  if (!/coverage unstated/.test(files.intel402)) {
    fail("intel402: the origin/liveness figures are not labelled coverage unstated");
  }

  // 9. The model derives from the committed files rather than hard-coding the answer.
  if (!/market-observatory\.generated\.json/.test(files.networkModel)) {
    fail("network-coverage.ts does not read the committed observatory snapshot");
  }
  if (!/x402-share\.generated\.json/.test(files.networkModel)) {
    fail("network-coverage.ts does not read the committed x402-share measurement");
  }

  return problems;
}
