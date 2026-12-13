/**
 * #690 — the network-coverage rules, as a pure function of file contents.
 *
 * Kept out of the guard so the guard's negative cases can be tested offline with doctored copies
 * (the established pattern: `check-board-site` / `check-socrata-snapshots`). The guard reads the
 * real bytes; the test proves a missing label, a reattached "Base market" and a Base-only claim on
 * the multi-chain total each turn it red.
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
 * @param {string} files.observatoryJson  committed observatory snapshot
 * @param {string} files.x402Json         committed x402-share measurement
 * @param {string} files.networkModel     the coverage model source
 * @param {string} files.lab              the two lab components, concatenated
 * @param {string} files.board            the 402board market component
 * @param {string} files.intel402         every intel402 page, concatenated
 * @param {string} files.research         docs/research/r57-chain-coverage.md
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
    if (typeof value !== "string") fail(`${name} is unreadable`);
  }
  if (problems.length > 0) return problems;

  // 1. The observatory's own committed definition still says "all networks".
  let observatory;
  try {
    observatory = JSON.parse(files.observatoryJson);
  } catch {
    fail("the committed observatory snapshot is not valid JSON");
  }
  if (observatory && !/all networks/i.test(observatory?.income7dUsd?.definitions?.transfers7d ?? "")) {
    fail("the observatory row no longer defines its transfers as all networks — the coverage label would be wrong");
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

  // 4. No surface calls the aggregate "the Base market", and the multi-chain total says so.
  for (const [name, text] of Object.entries(surfaces)) {
    if (/Base market/i.test(text)) fail(`${name}: copy still says "Base market" — the aggregate is multi-chain`);
  }
  const labCopy = `${files.lab}\n${files.networkModel}`;
  if (!/multi-chain: all networks/.test(labCopy)) {
    fail("lab: the observatory total is not labelled multi-chain: all networks");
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

  // 5. The split constants are the committed research bytes, not a paraphrase.
  for (const amount of ["92,633.79", "45,007.71", "28,243.83", "19,354.62"]) {
    if (!files.research.includes(amount)) {
      fail(`research: the R57 probe does not contain $${amount} — the split copy has drifted from its source`);
    }
  }

  // 6. intel402: every page states its figure coverage, and every priced page says Base only.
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

  // 7. The model derives from the committed files rather than hard-coding the answer.
  if (!/market-observatory\.generated\.json/.test(files.networkModel)) {
    fail("network-coverage.ts does not read the committed observatory snapshot");
  }
  if (!/x402-share\.generated\.json/.test(files.networkModel)) {
    fail("network-coverage.ts does not read the committed x402-share measurement");
  }

  // 8. "all networks" is not used as a substitute for a split where the capture has none.
  for (const [name, text] of [
    ["listings.ts", files.listings],
    ["market-organic.ts", files.organic],
  ]) {
    if (/all networks/.test(text) && !/no per-chain split|multi-chain/.test(text)) {
      fail(`${name}: still says "all networks" without saying there is no per-chain split`);
    }
  }

  return problems;
}
