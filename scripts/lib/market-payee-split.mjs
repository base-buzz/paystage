/**
 * #1557 / R452 — the payee-market paid/tail split and its chain scope.
 *
 * R168's split (sweep 2026-12-14 joined to the 2026-12-16 volume capture) divides the Base-EVM
 * payees into the 275 shipping cohort and the 1,932 outside it; 1,251 of the outside cohort have a
 * transfer in the observatory's 7-day field and 681 do not. The source of the field is **Base USDC**
 * ("income is all USDC received by its payout address on Base"), so the 681 is a zero on that field,
 * never "never paid".
 *
 * R452 then read all 681 payout addresses on Arbitrum, Polygon and Optimism for the same seven-day
 * window: 4 of 681 (0.59%) have a USDC receipt there (one of them — api.blackforge.so — through two
 * EIP-3009 `transferWithAuthorization` transfers at its listed 0.005 USDC price) and 677 of 681 have
 * none on the three chains read. Ethereum, eip155:5042, eip155:4663 and Solana were not read.
 *
 * This module derives the small published record from the committed R452 research artefact and holds
 * the guard: a split with no chain scope, no unread chains, no either capture date, or a label that
 * says "no recorded payment" is not publishable.
 *
 *   node scripts/gen-market-payee-split.mjs            # write the artefact
 *   node scripts/gen-market-payee-split.mjs --check    # re-derive; exit 1 when the artefact drifted
 */
import { createHash } from "node:crypto";

export const SCHEMA = "paystage-market-payee-split/v1";

export const RESEARCH_FILE = "docs/research/r452-other-chain-read-2026-12-17.json";
/** R452's committed JSON hash, as printed in the findings file. */
export const RESEARCH_SHA256 = "94d31021f24bacae297de7c9831f01d198fd1391c75a5604e30caccfa487cc53";

export const SWEEP_DATE = "2026-12-14";
export const VOLUME_DATE = "2026-12-16";
export const SWEEP_FILE = "docs/state/host-sweep-2026-12-14.json";
export const VOLUME_FILE = "docs/state/market-snapshots/2026-12-16-6c0ebf9404b8b7a0.json.gz";

/** The exact label R452 asks for: the observed field's scope is Base USDC, not "no payment". */
export const ZERO_FIELD_LABEL = "no Base-USDC receipt in the observatory's 7-day field";
export const PAID_FIELD_LABEL = "Base-USDC receipt in the observatory's 7-day field";

/** The three chains R452 read for all 681 addresses, in the report's order. */
export const CHAINS_READ = [
  { chain: "arbitrum", name: "Arbitrum" },
  { chain: "optimism", name: "Optimism" },
  { chain: "polygon", name: "Polygon" },
];

/** The chains R452 could not read; named on the page beside the 4/681 so the floor is explicit. */
export const UNREAD_CHAINS = [
  { chain: "eip155:1", name: "Ethereum", label: "Ethereum", reason: "public RPCs refused archive logs; Flashbots pruned history" },
  { chain: "eip155:5042", name: null, label: "eip155:5042", reason: "4 payees advertise" },
  { chain: "eip155:4663", name: null, label: "eip155:4663", reason: "1 payee advertises" },
  { chain: "Solana", name: "Solana", label: "Solana", reason: "EVM payee address cannot be queried" },
];

/**
 * The four other-chain receipts, from R452's findings table. The shapes are not fields in the JSON,
 * so they are pinned here and checked against the JSON hits below (the EIP-3009 entry is the one whose
 * amounts each equal the host's listed price).
 */
const RECEIPT_SHAPES = {
  "0x9723b022cebb47ba2af605144ef0b2cd8d85d832": "2 × EIP-3009 transferWithAuthorization at the listed 0.005 USDC price on Arbitrum",
  "0xa89198990f10faf56ec9585c16dfd931973bfbd7": "receiveMessage bridge call plus 4 plain transfers on Arbitrum",
  "0x97837b167517fad8d55be4b4cb0b7f98aa6c1446": "ERC-4337 EntryPoint handleOps on Arbitrum",
  "0x789deab8c53f8f70f396e695daf05a8064897601": "withdrawV2 withdrawal on Optimism",
};

const r1 = (value) => Math.round(value * 10) / 10;
const r2 = (value) => Math.round(value * 100) / 100;

/** Parse the dates out of R452's reproduced predicate — never type them into the generator. */
export function datesFromResearch(research) {
  const predicate = String(research?.population?.predicate ?? "");
  const sweep = /sweep\s+(\d{4}-\d{2}-\d{2})/.exec(predicate)?.[1] ?? null;
  const volume = /snapshot\s+(\d{4}-\d{2}-\d{2})/.exec(predicate)?.[1] ?? null;
  if (!sweep || !volume) throw new Error("market-payee-split: R452's predicate does not name both capture dates");
  return { sweep, volume };
}

function parseUnread(entry) {
  const text = String(entry).trim();
  const match = /^(.*?)\s+\((.*)\)$/.exec(text);
  const head = match ? match[1].trim() : text;
  const reason = match ? match[2].trim() : "";
  const parts = head.split(/\s+/);
  if (parts[0].startsWith("eip155:")) {
    const name = parts.length > 1 ? parts.slice(1).join(" ") : null;
    return { chain: parts[0], name, label: name ?? parts[0], reason };
  }
  return { chain: head, name: head, label: head, reason };
}

/** Derive every published field from the committed R452 artefact. */
export function derivePayeeSplit(research) {
  if (!research || typeof research !== "object") throw new Error("market-payee-split: R452 research is missing");
  const population = research.population;
  const hostRead = research.hostRead;
  if (!population || !hostRead) throw new Error("market-payee-split: R452 has no population/hostRead block");
  const dates = datesFromResearch(research);

  const hits = Array.isArray(research.hits) ? research.hits : [];
  const hitsByPayee = new Map();
  for (const hit of hits) {
    const payee = String(hit?.payee ?? "").toLowerCase();
    if (!/^0x[0-9a-f]{40}$/.test(payee)) throw new Error(`market-payee-split: malformed payee in a hit: ${String(hit?.payee)}`);
    if (!hitsByPayee.has(payee)) hitsByPayee.set(payee, []);
    hitsByPayee.get(payee).push(hit);
  }

  const chainsRead = CHAINS_READ.map(({ chain, name }) => {
    const source = research.chains?.[chain];
    if (!source) throw new Error(`market-payee-split: R452 has no ${chain} chain block`);
    const chainHits = Array.isArray(source.hits) ? source.hits : [];
    const payees = new Set(chainHits.map((hit) => String(hit.payee).toLowerCase()));
    return {
      chain,
      name,
      payeesRead: source.payeesRead,
      payeesWithReceipt: payees.size,
      transfers7d: chainHits.length,
    };
  });

  const withHits = research.payeesWithHits && typeof research.payeesWithHits === "object" ? research.payeesWithHits : {};
  const receipts = Object.entries(withHits)
    .map(([rawPayee, rows]) => {
      const payee = rawPayee.toLowerCase();
      const hostRow = Array.isArray(rows) ? rows[0] : rows;
      if (!hostRow) throw new Error(`market-payee-split: ${rawPayee} has no host row`);
      const payeeHits = hitsByPayee.get(payee) ?? [];
      if (payeeHits.length === 0) throw new Error(`market-payee-split: ${rawPayee} has no hits in R452`);
      const chains = [...new Set(payeeHits.map((hit) => String(hit.chain)))].sort();
      const atomic = payeeHits.reduce((sum, hit) => sum + Number(hit.amount), 0);
      if (!Number.isFinite(atomic)) throw new Error(`market-payee-split: ${rawPayee} has a non-numeric amount`);
      const listedPriceUsd = Number(hostRow.pagePrice);
      const priceAtomic = Math.round(listedPriceUsd * 1e6);
      const atListedPrice = payeeHits.length > 0 && payeeHits.every((hit) => Number(hit.amount) === priceAtomic);
      const shape = RECEIPT_SHAPES[payee];
      if (!shape) throw new Error(`market-payee-split: no receipt shape recorded for ${payee}`);
      return {
        payee,
        host: hostRow.host ?? null,
        path: hostRow.path ?? null,
        advertisedNetworks: Array.isArray(hostRow.networks) ? hostRow.networks : [],
        reportedTransfers7d: hostRow.transfers7d ?? null,
        listedPriceUsd,
        chains,
        transfers7d: payeeHits.length,
        amountUsd: Number((atomic / 1e6).toFixed(6)),
        atListedPrice,
        shape,
      };
    })
    .sort((a, b) => Number(b.atListedPrice) - Number(a.atListedPrice) || String(a.host).localeCompare(String(b.host)));

  const unpaid = population.outsideUnpaid;
  const paid = population.outsidePaid;
  const outside = population.outsideCohort;
  if (paid + unpaid !== outside) throw new Error("market-payee-split: the outside cohort does not close (paid + unpaid ≠ outside)");
  if (population.shippingCohort + outside !== population.baseEvmPayees) {
    throw new Error("market-payee-split: the Base-EVM population does not close (shipping + outside ≠ Base-EVM)");
  }

  const payeesWithReceipt = new Set(receipts.map((row) => row.payee)).size;
  const payeesWithout = unpaid - payeesWithReceipt;
  if (payeesWithReceipt !== receipts.length) throw new Error("market-payee-split: a receipt payee has no host row");

  const nonBaseEvm = hostRead.payeesAdvertiseAnyNonBaseEvm;
  const unreadChains = (Array.isArray(research.notRead) ? research.notRead : []).map(parseUnread);

  return {
    schema: SCHEMA,
    sources: {
      research: {
        file: RESEARCH_FILE,
        schema: research.schema ?? null,
        generatedAt: research.generatedAt ?? null,
        sha256: RESEARCH_SHA256,
      },
      sweep: {
        file: SWEEP_FILE,
        date: dates.sweep,
        window: "2026-12-14 host sweep, grouped by payTo",
      },
      volume: {
        file: VOLUME_FILE,
        date: dates.volume,
        window: "observatory 7-day field captured 2026-12-16",
      },
    },
    labels: {
      paidField: PAID_FIELD_LABEL,
      zeroField: ZERO_FIELD_LABEL,
      caveat:
        "Only api.blackforge.so's two EIP-3009 transfers match a listed price; the other three are bridge, ERC-4337 and withdrawal address inflows, not x402 revenue.",
    },
    population: {
      baseEvmPayees: population.baseEvmPayees,
      shippingCohort: population.shippingCohort,
      outsideCohort: outside,
      outsidePaid: paid,
      outsideUnpaid: unpaid,
      outsideUnpaidPct: r1((unpaid / outside) * 100),
      unpaidNoMainnetHost: population.outsideUnpaidNoMainnetHost,
    },
    exposure: {
      advertiseAnyNonBaseEvm: nonBaseEvm,
      advertiseAnyNonBaseEvmPct: r1((nonBaseEvm / unpaid) * 100),
      advertiseSolana: hostRead.payeesAdvertiseSolana,
      advertiseBaseOnly: hostRead.payeesAdvertiseBaseOnlyExactly,
      advertiseNoNetworks: hostRead.payeesAdvertiseNoNetworks,
      advertiseOnlyRareChains: hostRead.payeesAdvertiseOnlyRareChain5042or4663,
      sweepHostRowsForUnpaid: hostRead.sweepHostRowsFor681,
      joinedHostRows: hostRead.joinedHostRows,
    },
    otherChainRead: {
      window: research.window ?? null,
      chainsRead,
      payeesWithReceipt,
      payeesWithReceiptPct: r2((payeesWithReceipt / unpaid) * 100),
      payeesWithNoReceipt: payeesWithout,
      payeesWithNoReceiptPct: r2((payeesWithout / unpaid) * 100),
      receipts,
      unreadChains,
    },
  };
}

/** Problems with a published split record; empty means it is valid and publishable. */
export function splitProblems(record) {
  const problems = [];
  if (!record || typeof record !== "object") return ["the split record is missing or not an object"];
  if (record.schema !== SCHEMA) problems.push(`schema is ${JSON.stringify(record.schema)}, expected ${SCHEMA}`);
  const sweepDate = record.sources?.sweep?.date;
  const volumeDate = record.sources?.volume?.date;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(sweepDate ?? ""))) problems.push("the split has no sweep capture date (R168 sweep 2026-12-14)");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(volumeDate ?? ""))) problems.push("the split has no volume capture date (2026-12-16)");
  if (sweepDate !== SWEEP_DATE) problems.push(`sweep date is ${JSON.stringify(sweepDate)}, expected ${SWEEP_DATE}`);
  if (volumeDate !== VOLUME_DATE) problems.push(`volume date is ${JSON.stringify(volumeDate)}, expected ${VOLUME_DATE}`);
  if (!record.sources?.sweep?.file || !record.sources?.volume?.file) problems.push("the split does not name both source files");
  if (record.labels?.zeroField !== ZERO_FIELD_LABEL) {
    problems.push(`the zero-field label must be "${ZERO_FIELD_LABEL}"`);
  }
  if (/no recorded payment|no transfers/i.test(JSON.stringify(record.labels ?? {}))) {
    problems.push('the split labels must not say "no recorded payment" or "no transfers"');
  }

  const p = record.population ?? {};
  for (const [key, value] of Object.entries({ baseEvmPayees: p.baseEvmPayees, shippingCohort: p.shippingCohort, outsideCohort: p.outsideCohort, outsidePaid: p.outsidePaid, outsideUnpaid: p.outsideUnpaid })) {
    if (!Number.isInteger(value)) problems.push(`population.${key} is not an integer`);
  }
  if (p.shippingCohort + p.outsideCohort !== p.baseEvmPayees) {
    problems.push("population does not close: shipping cohort + outside cohort ≠ Base-EVM payees");
  }
  if (p.outsidePaid + p.outsideUnpaid !== p.outsideCohort) {
    problems.push("the outside cohort does not close: paid + unpaid ≠ outside cohort");
  }
  if (p.outsideUnpaid > 0 && Math.abs((p.outsideUnpaid / p.outsideCohort) * 100 - p.outsideUnpaidPct) > 0.06) {
    problems.push("outsideUnpaidPct does not re-derive from unpaid / outside cohort");
  }

  const e = record.exposure ?? {};
  if (!Number.isInteger(e.advertiseAnyNonBaseEvm)) problems.push("exposure.advertiseAnyNonBaseEvm is missing");
  if (e.advertiseAnyNonBaseEvm > p.outsideUnpaid) problems.push("more payees advertise a non-Base EVM chain than are in the unpaid tail");
  if (e.advertiseAnyNonBaseEvm > 0 && Math.abs((e.advertiseAnyNonBaseEvm / p.outsideUnpaid) * 100 - e.advertiseAnyNonBaseEvmPct) > 0.06) {
    problems.push("exposure.advertiseAnyNonBaseEvmPct does not re-derive from the unpaid tail");
  }

  const o = record.otherChainRead ?? {};
  const chains = Array.isArray(o.chainsRead) ? o.chainsRead : [];
  const readNames = chains.map((row) => row.name);
  for (const required of ["Arbitrum", "Polygon", "Optimism"]) {
    if (!readNames.includes(required)) problems.push(`the chain scope does not name the read chain ${required}`);
  }
  for (const chain of chains) {
    if (chain.payeesRead !== p.outsideUnpaid) problems.push(`${chain.name} read ${chain.payeesRead} payees, expected all ${p.outsideUnpaid} of the unpaid tail`);
    if (!Number.isInteger(chain.payeesWithReceipt) || !Number.isInteger(chain.transfers7d)) problems.push(`${chain.name} has no receipt/transfer count`);
  }
  const unread = Array.isArray(o.unreadChains) ? o.unreadChains : [];
  const unreadText = unread.map((row) => `${row.label ?? ""} ${row.chain ?? ""} ${row.reason ?? ""}`).join(" | ");
  for (const required of ["Ethereum", "eip155:5042", "eip155:4663", "Solana"]) {
    if (!unreadText.includes(required)) problems.push(`the unread chains do not name ${required}`);
  }
  if (!o.window || !o.window.from || !o.window.to) problems.push("the other-chain read has no window");

  const receipts = Array.isArray(o.receipts) ? o.receipts : [];
  if (receipts.length !== o.payeesWithReceipt) problems.push(`receipts has ${receipts.length} rows, payeesWithReceipt says ${o.payeesWithReceipt}`);
  if (o.payeesWithReceipt + o.payeesWithNoReceipt !== p.outsideUnpaid) {
    problems.push("the other-chain read does not close: receipt payees + payees with none on the read chains ≠ unpaid tail");
  }
  if (o.payeesWithReceipt > 0 && Math.abs((o.payeesWithReceipt / p.outsideUnpaid) * 100 - o.payeesWithReceiptPct) > 0.01) {
    problems.push("payeesWithReceiptPct does not re-derive from the unpaid tail");
  }
  if (!receipts.some((row) => row.atListedPrice === true)) problems.push("no other-chain receipt is marked as matching a listed price");
  if (receipts.filter((row) => row.atListedPrice === true).length !== 1) problems.push("exactly one other-chain receipt should match its listed price (R452)");
  if (receipts.filter((row) => row.atListedPrice === false).length !== receipts.length - 1) {
    problems.push("every other-chain receipt must state whether it matches the listed price");
  }
  for (const receipt of receipts) {
    if (typeof receipt.shape !== "string" || receipt.shape.trim() === "") problems.push(`receipt ${receipt.host ?? receipt.payee} has no shape`);
    if (receipt.reportedTransfers7d !== 0) problems.push(`receipt ${receipt.host ?? receipt.payee} does not report 0 in the observatory field`);
  }
  return problems;
}

/**
 * The clauses a rendered split surface must carry. A split written without its chain scope or either
 * capture date fails here, which is the guard #1557 asks for.
 */
export const REQUIRED_SURFACE_MARKERS = [
  { name: "split marker", pattern: /data-payee-split(?![-a-z])/ },
  { name: "split dates marker", pattern: /data-payee-split-dates[^>]*\{splitDatesLabel\(\)\}/s },
  { name: "split chain-scope marker", pattern: /data-payee-split-chain-scope[^>]*\{splitChainScopeSentence\(\)\}/s },
  { name: "split headline", pattern: /splitHeadlineSentence\(\)/ },
  { name: "other-chain sentence", pattern: /splitOtherChainSentence\(\)/ },
  { name: "unpaid-tail zero label", pattern: /splitZeroFieldSentence\(\)|PAYEE_SPLIT\.labels\.zeroField/ },
];

const stripComments = (text) =>
  text.replace(/\/\*[\s\S]*?\*\//g, " ").replace(/(^|[^:])\/\/[^\n]*/g, "$1 ");

/** Problems with the rendered source of a split surface; empty means chain + dates + scope are wired in. */
export function splitSurfaceProblems(pageText, label = "page") {
  const problems = [];
  const text = String(pageText ?? "");
  if (!/market-payee-split/.test(text)) problems.push(`${label} does not import the committed split model`);
  for (const marker of REQUIRED_SURFACE_MARKERS) {
    if (!marker.pattern.test(text)) problems.push(`${label} renders the split without its ${marker.name}`);
  }
  const plain = stripComments(text);
  // The phrases are banned unless the same sentence names the chain. Our copy never uses them at all.
  for (const phrase of [/no recorded payment/gi, /no transfers/gi]) {
    for (const match of plain.matchAll(phrase)) {
      const start = Math.max(0, match.index - 120);
      const end = Math.min(plain.length, match.index + match[0].length + 120);
      const around = plain.slice(start, end);
      if (!/\b(Base|Arbitrum|Polygon|Optimism)\b/.test(around)) {
        problems.push(`${label} prints "${match[0]}" without naming the chain beside it`);
      }
    }
  }
  return problems;
}

export function sha256(text) {
  return createHash("sha256").update(text).digest("hex");
}
