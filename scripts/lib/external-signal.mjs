/**
 * The external-arrival tripwire (#1201).
 *
 * Six properties, six exact arrival signals, one daily check:
 *
 *   paystage.xyz     a faucet drip to an address we did not fund
 *   vouchguard.app   a pass issued by a wallet we did not create
 *   402board.com     an anonymised hit on /p/<address>, or an external read of
 *                    directory.json from a non-crawler user agent
 *   intel402.xyz     a paid call whose caller provenance is unknown-agent
 *   the402pump.fun   an endpoint launched by a wallet that is not ours
 *   mint402.xyz      a mint run by a third party
 *
 * Three rules are encoded here, not left to the renderer:
 *
 *   1. **Our own traffic is excluded by construction.** The three provenance labels we
 *      generate (`dev-loadgen`, `our-probe`, `operator-agent`) — and their legacy stored
 *      spellings `synthetic` and `test` — can never produce a signal. The report says so
 *      on every run, including the green one.
 *   2. **A zero is not a success.** A surface whose instrument is absent, unreadable or
 *      lacks the field the signal needs is `not measured`: its count is `null`, never 0,
 *      and the check cannot report green while any surface is not measured.
 *   3. **The earliest signal wins.** When more than one surface has a hit, the report names
 *      the earliest by timestamp with its surface, evidence row and time; ties keep the
 *      surface order declared below.
 *
 * Pure module: no filesystem, no network, no clock. The CLI passes rows and a clock in.
 */

export const OWN_PROVENANCE_LABELS = Object.freeze(["dev-loadgen", "our-probe", "operator-agent"]);
export const EXCLUDED_BY_CONSTRUCTION = OWN_PROVENANCE_LABELS;

/** Stored caller_provenance values map onto the four public provenance labels. */
const CALLER_TO_SOURCE = Object.freeze({
  "own-ci": "dev-loadgen",
  "own-loadgen": "dev-loadgen",
  "own-probe": "our-probe",
  "operator-agent": "operator-agent",
  unknown: "unknown-agent",
});

/** Legacy stored values are read, never rewritten (see apps/console/src/lib/provenance.ts). */
const LEGACY_SOURCE_ALIAS = Object.freeze({
  synthetic: "dev-loadgen", // provenance-wording: stored-value
  test: "our-probe",
  real: "unknown-agent",
  "free-tier": "unknown-agent",
});

const PUBLIC_LABELS = new Set(["dev-loadgen", "our-probe", "operator-agent", "unknown-agent"]);

/** Fold a row's caller_provenance/source onto one of the four public provenance labels. */
export function eventProvenance(event) {
  const caller = String(event?.caller_provenance ?? "").trim().toLowerCase();
  const mapped = CALLER_TO_SOURCE[caller];
  if (mapped !== undefined && mapped !== "unknown-agent") return mapped;
  const source = String(event?.source ?? "").trim().toLowerCase();
  if (PUBLIC_LABELS.has(source)) return source;
  return LEGACY_SOURCE_ALIAS[source] ?? "unknown-agent";
}

/** True when a provenance label names traffic this project caused. */
export function isOwnProvenance(label) {
  const normalised = normaliseProvenanceLabel(label);
  return OWN_PROVENANCE_LABELS.includes(normalised);
}

export function normaliseProvenanceLabel(raw) {
  const value = String(raw ?? "").trim().toLowerCase();
  if (OWN_PROVENANCE_LABELS.includes(value) || value === "unknown-agent") return value;
  if (CALLER_TO_SOURCE[value]) return CALLER_TO_SOURCE[value];
  return LEGACY_SOURCE_ALIAS[value] ?? "unknown-agent";
}

/** The six surfaces in tie-break order. Each carries the exact signal it watches and the lane to aim next. */
export const SURFACES = Object.freeze([
  Object.freeze({
    id: "paystage.xyz",
    property: "paystage.xyz",
    signal: "a faucet drip to an address we did not fund",
    instrument: "faucet_drips ledger compared with the published own-address list",
    nextLane: "lane/paystage-xyz-first-external-faucet-drip",
    nextAction: "aim the next lane at the paystage.xyz faucet funnel — the address we did not fund received a drip.",
  }),
  Object.freeze({
    id: "vouchguard.app",
    property: "vouchguard.app",
    signal: "a pass issued by a wallet we did not create",
    instrument: "vouchguard_passes.holder_address (owner_wallet/wallet fallback) compared with the published own-address list",
    nextLane: "lane/vouchguard-app-first-external-wallet-pass",
    nextAction: "aim the next lane at the vouchguard.app wallet door — a wallet we did not create issued a pass.",
  }),
  Object.freeze({
    id: "402board.com",
    property: "402board.com",
    signal:
      "an anonymised hit on a /seller/<address> (or legacy /p/<address>) page, or an external read of directory.json from a non-crawler user agent",
    instrument:
      "per-path pageview on /seller/<address> and /p/<address> plus a /directory.json read log with the user-agent class",
    nextLane: "lane/402board-com-first-external-reader",
    nextAction: "aim the next lane at 402board.com's payee page and directory distribution — a stranger read a row.",
  }),
  Object.freeze({
    id: "intel402.xyz",
    property: "intel402.xyz",
    signal: "a paid call whose caller provenance is unknown-agent",
    instrument: "events rows for intel402 tools with decision settled/pay and provenance not in the three own labels",
    nextLane: "lane/intel402-xyz-first-external-paid-call",
    nextAction: "aim the next lane at intel402.xyz — an unlabelled caller paid for a seller-intelligence call.",
  }),
  Object.freeze({
    id: "the402pump.fun",
    property: "the402pump.fun",
    signal: "an endpoint launched by a wallet that is not ours",
    instrument: "arena_beacons rows carrying a wallet/agent_key wallet address not on the own-address list",
    nextLane: "lane/the402pump-fun-first-external-launch",
    nextAction: "aim the next lane at the402pump.fun launch flow — a wallet that is not ours launched an endpoint.",
  }),
  Object.freeze({
    id: "mint402.xyz",
    property: "mint402.xyz",
    signal: "a mint run by a third party",
    instrument: "mint_requests rows compared with the published own-mint-run list (the table stores no runner provenance)",
    nextLane: "lane/mint402-xyz-first-third-party-mint",
    nextAction: "aim the next lane at mint402.xyz seller onboarding — a third party ran mint.",
  }),
]);

const SURFACE_BY_ID = new Map(SURFACES.map((surface) => [surface.id, surface]));

/** Lowercase an EVM address; CAIP-10 `eip155:8453:0x…` is accepted and reduced to its address. */
export function normaliseAddress(raw) {
  if (typeof raw !== "string") return null;
  const value = raw.trim().toLowerCase();
  const match = /(?:^|:)(0x[0-9a-f]{40})$/.exec(value);
  return match ? match[1] : null;
}

function addressSet(addresses) {
  const set = new Set();
  for (const entry of addresses ?? []) {
    const value = typeof entry === "string" ? entry : entry?.address;
    const address = normaliseAddress(value);
    if (address) set.add(address);
  }
  return set;
}

function rowTime(row, fields) {
  for (const field of fields) {
    const value = row?.[field];
    if (value === null || value === undefined || value === "") continue;
    const ms = typeof value === "number" ? value : Date.parse(String(value));
    if (Number.isFinite(ms)) return { ms, iso: new Date(ms).toISOString() };
    return { error: `row time field "${field}" is not readable: ${JSON.stringify(value)}` };
  }
  return { error: `row has none of the expected time fields (${fields.join(", ")})` };
}

function compact(parts) {
  return parts
    .filter((part) => part.value !== null && part.value !== undefined && part.value !== "")
    .map((part) => `${part.key}=${part.value}`)
    .join(" ");
}

function evidenceOf(table, row, fields) {
  const id = row?.id !== undefined && row?.id !== null ? `#${row.id}` : "";
  return `${table}${id}${fields ? ` ${fields}` : ""}`.trim();
}

function makeSignal(surfaceId, { time, row, evidence, fact }) {
  const surface = SURFACE_BY_ID.get(surfaceId);
  if (!surface) throw new Error(`unknown surface ${surfaceId}`);
  return {
    surface: surface.id,
    signal: surface.signal,
    time: time.iso,
    timeMs: time.ms,
    evidenceRow: row,
    evidence,
    fact: fact ?? null,
    nextLane: surface.nextLane,
    nextAction: surface.nextAction,
  };
}

/**
 * Selector result shape. `measured:false` means the instrument could not answer and
 * `count` must stay null — a caller must never coerce this to 0.
 */
function measured(rows, signals, extra = {}) {
  return {
    measured: true,
    calculated: rows,
    signals: signals.sort((a, b) => a.timeMs - b.timeMs),
    excludedOwn: extra.excludedOwn ?? 0,
    excludedOwnLabels: extra.excludedOwnLabels ?? 0,
    excludedCrawlers: extra.excludedCrawlers ?? 0,
    excludedNoWallet: extra.excludedNoWallet ?? 0,
  };
}

function notMeasured(reason) {
  return { measured: false, reason };
}

export function selectFaucetDrips(rows, ownAddresses) {
  const own = addressSet(ownAddresses);
  const signals = [];
  let excludedOwn = 0;
  let excludedOwnLabels = 0;
  for (const row of rows) {
    const provenance = eventProvenance(row);
    if (isOwnProvenance(provenance)) {
      excludedOwnLabels += 1;
      continue;
    }
    const address = normaliseAddress(row?.address);
    if (!address) continue;
    if (own.has(address)) {
      excludedOwn += 1;
      continue;
    }
    const time = rowTime(row, ["created_at", "ts", "at"]);
    if (time.error) return notMeasured(`faucet_drips row has no readable time — ${time.error}`);
    signals.push(
      makeSignal("paystage.xyz", {
        time,
        row,
        fact: { address, tx_hash: row.tx_hash ?? null, amount_usdc: row.amount_usdc ?? null },
        evidence: evidenceOf(
          "faucet_drips",
          row,
          compact([
            { key: "address", value: address },
            { key: "tx", value: row.tx_hash },
            { key: "amount_usdc", value: row.amount_usdc },
            { key: "at", value: time.iso },
          ]),
        ),
      }),
    );
  }
  return measured(rows.length, signals, { excludedOwn, excludedOwnLabels });
}

export function selectVouchguardPasses(rows, ownAddresses) {
  const own = addressSet(ownAddresses);
  const signals = [];
  let excludedOwn = 0;
  let excludedOwnLabels = 0;
  let withoutWallet = 0;
  for (const row of rows) {
    const provenance = eventProvenance(row);
    if (isOwnProvenance(provenance)) {
      excludedOwnLabels += 1;
      continue;
    }
    // Production stores the holder wallet in holder_address (#1256/ff9b3577); owner_wallet/wallet are accepted as
    // legacy/alternate spellings so an older or synthetic row still resolves to its wallet.
    const rawWallet = [row?.holder_address, row?.owner_wallet, row?.wallet].find(
      (value) => value !== null && value !== undefined && String(value).trim() !== "",
    );
    if (rawWallet === undefined) {
      withoutWallet += 1;
      continue;
    }
    const wallet = normaliseAddress(rawWallet);
    if (!wallet) return notMeasured(`vouchguard_passes row ${row?.id ?? "?"} has an unreadable holder_address`);
    if (own.has(wallet)) {
      excludedOwn += 1;
      continue;
    }
    const time = rowTime(row, ["created_at", "ts", "at"]);
    if (time.error) return notMeasured(`vouchguard_passes row has no readable time — ${time.error}`);
    signals.push(
      makeSignal("vouchguard.app", {
        time,
        row,
        fact: { id: row.id ?? null, holder_address: rawWallet, wallet },
        evidence: evidenceOf(
          "vouchguard_passes",
          row,
          compact([
            { key: "holder_address", value: rawWallet },
            { key: "created_at", value: time.iso },
          ]),
        ),
      }),
    );
  }
  return measured(rows.length, signals, { excludedOwn, excludedOwnLabels, excludedNoWallet: withoutWallet });
}

export function selectBoardHits(rows) {
  const signals = [];
  let excludedOwnLabels = 0;
  let excludedCrawlers = 0;
  for (const row of rows) {
    const provenance = eventProvenance(row);
    if (isOwnProvenance(provenance)) {
      excludedOwnLabels += 1;
      continue;
    }
    const rawPath = row?.path ?? row?.page ?? row?.url ?? null;
    if (typeof rawPath !== "string" || rawPath.trim() === "") continue;
    let pathname;
    try {
      pathname = new URL(rawPath, "https://402board.com").pathname;
    } catch {
      pathname = rawPath;
    }
    const callerClass = String(row?.caller_class ?? row?.caller_provenance ?? row?.user_agent_class ?? row?.class ?? "").trim().toLowerCase();
    // The live board serves a payee page at /seller/<address>; /p/<address> is kept because the row named it and
    // older links may still arrive. Both are the same surface signal.
    const isPayeePage = /^\/(?:seller|p)\/[^/]+\/?$/.test(pathname);
    const isDirectoryRead = pathname === "/directory.json";
    if (!isPayeePage && !isDirectoryRead) continue;
    if (isDirectoryRead && callerClass === "crawler") {
      excludedCrawlers += 1;
      continue;
    }
    if (isDirectoryRead && callerClass === "own") {
      excludedOwnLabels += 1;
      continue;
    }
    const time = rowTime(row, ["at", "ts", "created_at", "time"]);
    if (time.error) return notMeasured(`402board.com hit has no readable time — ${time.error}`);
    signals.push(
      makeSignal("402board.com", {
        time,
        row,
        fact: { path: pathname, caller_class: callerClass || "unknown" },
        evidence: evidenceOf(
          "402board_hits",
          row,
          compact([
            { key: "path", value: pathname },
            { key: "caller_class", value: callerClass || "unknown" },
            { key: "at", value: time.iso },
          ]),
        ),
      }),
    );
  }
  return measured(rows.length, signals, { excludedOwnLabels, excludedCrawlers });
}

/**
 * Whether `amount_usdc` is a positive amount, read exactly.
 *
 * The live read selects `amount_usdc::text` (see `check-external-signal.mjs`); a float would make an
 * unreadable value look like a paid call and lose precision on a value the signal only needs to
 * compare against zero. The integer part is parsed with `BigInt`; a fractional-only value is
 * positive when its fractional digits contain a nonzero digit. Numbers are accepted only as exact
 * safe integers for hand-built fixtures, never as a decimal float.
 */
function isPositiveAmount(value) {
  if (typeof value === "number") return Number.isSafeInteger(value) && value > 0;
  if (typeof value !== "string") return false;
  const match = /^(\d+)(?:\.(\d+))?$/.exec(value.trim());
  if (match === null) return false;
  return BigInt(match[1]) > 0n || /[1-9]/.test(match[2] ?? "");
}

function isPaidDecision(decision) {
  const value = String(decision ?? "").trim().toLowerCase();
  return value === "settled" || value === "pay" || value === "paid";
}

export function selectIntel402Calls(rows) {
  const signals = [];
  let excludedOwn = 0;
  let excludedOwnLabels = 0;
  for (const row of rows) {
    const tool = String(row?.tool ?? "").trim().toLowerCase();
    if (!/^intel402[./]/.test(tool) && tool !== "intel402") continue;
    const provenance = eventProvenance(row);
    if (isOwnProvenance(provenance)) {
      excludedOwnLabels += 1;
      continue;
    }
    const payer = typeof row?.payer === "string" && row.payer.trim() !== "" ? row.payer : null;
    if (!isPaidDecision(row?.decision) && !(isPositiveAmount(row?.amount_usdc) && payer !== null)) continue;
    if (provenance !== "unknown-agent") continue;
    const time = rowTime(row, ["ts", "created_at", "at"]);
    if (time.error) return notMeasured(`intel402 events row has no readable time — ${time.error}`);
    signals.push(
      makeSignal("intel402.xyz", {
        time,
        row,
        fact: {
          id: row.id ?? null,
          tool: row.tool ?? null,
          decision: row.decision ?? null,
          source: row.source ?? null,
          caller_provenance: row.caller_provenance ?? null,
          amount_usdc: row.amount_usdc ?? null,
          payer,
        },
        evidence: evidenceOf(
          "events",
          row,
          compact([
            { key: "tool", value: row.tool },
            { key: "decision", value: row.decision },
            { key: "source", value: row.source },
            { key: "caller_provenance", value: row.caller_provenance },
            { key: "amount_usdc", value: row.amount_usdc },
            { key: "payer", value: payer },
            { key: "ts", value: time.iso },
          ]),
        ),
      }),
    );
  }
  return measured(rows.length, signals, { excludedOwn, excludedOwnLabels });
}

export function selectPumpLaunches(rows, ownAddresses) {
  const own = addressSet(ownAddresses);
  const signals = [];
  let excludedOwn = 0;
  let excludedOwnLabels = 0;
  for (const row of rows) {
    const provenance = eventProvenance(row);
    if (isOwnProvenance(provenance)) {
      excludedOwnLabels += 1;
      continue;
    }
    const agentKey = typeof row?.agent_key === "string" ? row.agent_key : "";
    const rawWallet = row?.wallet ?? (agentKey.startsWith("wallet:") ? agentKey.slice("wallet:".length) : null);
    if (rawWallet === null || rawWallet === undefined || String(rawWallet).trim() === "") continue;
    const wallet = normaliseAddress(rawWallet);
    if (!wallet) return notMeasured(`arena_beacons row ${row?.id ?? "?"} has an unreadable wallet`);
    if (own.has(wallet)) {
      excludedOwn += 1;
      continue;
    }
    const time = rowTime(row, ["created_at", "ts", "at"]);
    if (time.error) return notMeasured(`arena_beacons row has no readable time — ${time.error}`);
    signals.push(
      makeSignal("the402pump.fun", {
        time,
        row,
        fact: { id: row.id ?? null, player: row.player ?? null, wallet, agent_key: row.agent_key ?? null },
        evidence: evidenceOf(
          "arena_beacons",
          row,
          compact([
            { key: "player", value: row.player },
            { key: "wallet", value: wallet },
            { key: "agent_key", value: row.agent_key },
            { key: "created_at", value: time.iso },
          ]),
        ),
      }),
    );
  }
  return measured(rows.length, signals, { excludedOwn, excludedOwnLabels });
}

function ownMintRunSet(ownRuns) {
  const set = new Set();
  for (const entry of ownRuns ?? []) {
    const value = typeof entry === "string" ? entry : entry?.id ?? entry?.run;
    if (value !== null && value !== undefined && String(value).trim() !== "") set.add(String(value).trim());
  }
  return set;
}

export function selectMintRuns(rows, ownMintRuns = []) {
  const own = ownMintRunSet(ownMintRuns);
  const signals = [];
  let excludedOwn = 0;
  let excludedOwnLabels = 0;
  for (const row of rows) {
    const provenance = eventProvenance(row);
    if (isOwnProvenance(provenance)) {
      excludedOwnLabels += 1;
      continue;
    }
    const runId = String(row?.run ?? row?.id ?? "").trim();
    if (runId && own.has(runId)) {
      excludedOwn += 1;
      continue;
    }
    const time = rowTime(row, ["at", "ts", "created_at"]);
    if (time.error) return notMeasured(`mint run has no readable time — ${time.error}`);
    const isMintRequest = row?.source_url !== undefined || row?.endpoint_slug !== undefined || row?.final_url !== undefined;
    signals.push(
      makeSignal("mint402.xyz", {
        time,
        row,
        fact: {
          run: row.run ?? row.id ?? null,
          source: row.source ?? null,
          runner: row.runner ?? null,
          source_url: row.source_url ?? null,
          endpoint_slug: row.endpoint_slug ?? null,
        },
        evidence: evidenceOf(
          isMintRequest ? "mint_requests" : "mint_runs",
          row,
          compact([
            { key: "run", value: row.run ?? row.id },
            { key: "source_url", value: row.source_url },
            { key: "endpoint_slug", value: row.endpoint_slug },
            { key: "source", value: row.source },
            { key: "runner", value: row.runner },
            { key: "at", value: time.iso },
          ]),
        ),
      }),
    );
  }
  return measured(rows.length, signals, { excludedOwn, excludedOwnLabels });
}

const SELECTORS = {
  "paystage.xyz": (rows, ctx) => selectFaucetDrips(rows, ctx.ownAddresses),
  "vouchguard.app": (rows, ctx) => selectVouchguardPasses(rows, ctx.ownAddresses),
  "402board.com": (rows) => selectBoardHits(rows),
  "intel402.xyz": (rows) => selectIntel402Calls(rows),
  "the402pump.fun": (rows, ctx) => selectPumpLaunches(rows, ctx.ownAddresses),
  "mint402.xyz": (rows, ctx) => selectMintRuns(rows, ctx.ownMintRuns),
};

/**
 * Evaluate all six surfaces.
 *
 * `input` maps a surface id to:
 *   { measured: true, rows: [...] }   — the instrument answered (0 rows is a measured zero)
 *   { measured: false, reason: "..." } — the instrument is missing or unreadable
 * Missing keys are `not measured`, never an empty success.
 */
export function evaluateExternalSignals({ input = {}, ownAddresses = [], ownMintRuns = [], now = new Date() } = {}) {
  const at = new Date(now);
  if (Number.isNaN(at.getTime())) throw new Error("now is not a valid date");
  const results = [];

  for (const surface of SURFACES) {
    const supplied = input[surface.id];
    if (!supplied || supplied.measured !== true) {
      results.push({
        id: surface.id,
        property: surface.property,
        signal: surface.signal,
        instrument: surface.instrument,
        measured: false,
        status: "not measured",
        external: null,
        count: null,
        considered: null,
        excludedOwn: null,
        excludedOwnLabels: null,
        reason:
          typeof supplied?.reason === "string" && supplied.reason.trim() !== ""
            ? supplied.reason
            : "no instrument supplied",
        signals: [],
        nextLane: surface.nextLane,
        nextAction: surface.nextAction,
      });
      continue;
    }

    let selected;
    try {
      const rows = Array.isArray(supplied.rows) ? supplied.rows : [];
      selected = SELECTORS[surface.id](rows, { ownAddresses, ownMintRuns });
    } catch (error) {
      selected = notMeasured(`instrument failed: ${error instanceof Error ? error.message : String(error)}`);
    }

    if (!selected.measured) {
      results.push({
        id: surface.id,
        property: surface.property,
        signal: surface.signal,
        instrument: surface.instrument,
        measured: false,
        status: "not measured",
        external: null,
        count: null,
        considered: null,
        excludedOwn: null,
        excludedOwnLabels: null,
        reason: selected.reason,
        signals: [],
        nextLane: surface.nextLane,
        nextAction: surface.nextAction,
      });
      continue;
    }

    results.push({
      id: surface.id,
      property: surface.property,
      signal: surface.signal,
      instrument: surface.instrument,
      measured: true,
      status: "measured",
      external: selected.signals.length,
      count: selected.signals.length,
      considered: selected.calculated,
      excludedOwn: selected.excludedOwn ?? 0,
      excludedOwnLabels: selected.excludedOwnLabels ?? 0,
      excludedCrawlers: selected.excludedCrawlers ?? 0,
      excludedNoWallet: selected.excludedNoWallet ?? 0,
      reason: null,
      signals: selected.signals,
      nextLane: surface.nextLane,
      nextAction: surface.nextAction,
    });
  }

  const allSignals = results
    .filter((result) => result.measured)
    .flatMap((result, surfaceOrder) =>
      result.signals.map((signal) => ({ signal, surfaceOrder: SURFACES.findIndex((entry) => entry.id === result.id), index: surfaceOrder })),
    );
  allSignals.sort((a, b) => a.signal.timeMs - b.signal.timeMs || a.surfaceOrder - b.surfaceOrder);

  const earliestSignal = allSignals.length > 0 ? allSignals[0].signal : null;
  const notMeasuredIds = results.filter((result) => !result.measured).map((result) => result.id);
  const measuredIds = results.filter((result) => result.measured).map((result) => result.id);

  let state;
  let exitCode;
  if (earliestSignal) {
    state = "external signal";
    exitCode = 10;
  } else if (notMeasuredIds.length > 0) {
    state = "not measured";
    exitCode = 2;
  } else {
    state = "no external signal yet";
    exitCode = 0;
  }

  return {
    at: at.toISOString(),
    state,
    exitCode,
    surfaces: results,
    earliestSignal,
    measuredSurfaces: measuredIds,
    notMeasuredSurfaces: notMeasuredIds,
    excludedByConstruction: [...EXCLUDED_BY_CONSTRUCTION],
    totals: {
      surfaces: results.length,
      measured: measuredIds.length,
      notMeasured: notMeasuredIds.length,
      externalSignals: allSignals.length,
    },
  };
}

/** Compact stdout for the daily check. */
export function formatReport(result) {
  const lines = [];
  const excluded = `excluded by construction: ${OWN_PROVENANCE_LABELS.join(", ")} — our own traffic is never a signal`;

  if (result.state === "no external signal yet") {
    lines.push(`external-signal: no external signal yet (green) — all ${result.totals.surfaces} surface(s) measured, 0 external signal(s)`);
  } else if (result.state === "not measured") {
    lines.push(
      `external-signal: not measured — ${result.totals.measured} of ${result.totals.surfaces} surface(s) measured with no signal, ` +
        `${result.totals.notMeasured} not measured (${result.notMeasuredSurfaces.join(", ")}); a missing instrument is never read as zero`,
    );
  } else {
    const earliest = result.earliestSignal;
    lines.push(`external-signal: EXTERNAL SIGNAL — earliest is on ${earliest.surface} at ${earliest.time}`);
    lines.push(`surface: ${earliest.surface}`);
    lines.push(`signal: ${earliest.signal}`);
    lines.push(`evidence row: ${earliest.evidence}`);
    lines.push(`time: ${earliest.time}`);
    lines.push(`next lane: ${earliest.nextLane}`);
  }

  lines.push(excluded);

  for (const surface of result.surfaces) {
    if (!surface.measured) {
      lines.push(`${surface.id}: not measured — ${surface.reason}`);
      continue;
    }
    const own =
      surface.excludedOwn && surface.id === "mint402.xyz"
        ? `, ${surface.excludedOwn} own mint run(s) excluded`
        : surface.excludedOwn
          ? `, ${surface.excludedOwn} own address(es) excluded`
          : "";
    const ownLabels = surface.excludedOwnLabels ? `, ${surface.excludedOwnLabels} own-provenance row(s) excluded` : "";
    const crawlers = surface.excludedCrawlers ? `, ${surface.excludedCrawlers} crawler(s) excluded` : "";
    const noWallet = surface.excludedNoWallet ? `, ${surface.excludedNoWallet} non-wallet pass(es) outside this signal` : "";
    lines.push(
      `${surface.id}: measured — ${surface.external} external signal(s) from ${surface.considered} row(s)${own}${ownLabels}${crawlers}${noWallet}`,
    );
  }

  return lines.join("\n");
}

/** The row the check opens in the incident store; the extra fields are kept for a local JSONL ledger. */
export function buildIncidentRow(signal, { now = new Date() } = {}) {
  const at = new Date(now).toISOString();
  const title = `External signal on ${signal.surface}: ${signal.signal}`;
  const summary =
    `Earliest external arrival on ${signal.surface} at ${signal.time}. ` +
    `Signal: ${signal.signal}. Evidence row: ${signal.evidence}. ` +
    `Next lane to aim: ${signal.nextLane} — ${signal.nextAction} ` +
    `Excluded by construction: ${OWN_PROVENANCE_LABELS.join(", ")} (our own traffic is never a signal).`;
  return {
    severity: "info",
    title,
    summary,
    status: "open",
    public: false,
    opened_at: at,
    surface: signal.surface,
    signal: signal.signal,
    evidence: signal.evidence,
    evidenceRow: signal.evidenceRow,
    time: signal.time,
    nextLane: signal.nextLane,
    nextAction: signal.nextAction,
  };
}

/** The subset of fields the Supabase `incidents` table accepts. */
export function toIncidentApiRow(row) {
  return {
    severity: row.severity,
    title: row.title,
    summary: row.summary,
    status: row.status,
    public: row.public,
  };
}
