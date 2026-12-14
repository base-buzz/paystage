/**
 * #1154 — the seller outreach kit: derive one honest, per-seller note from the committed sweep and capture,
 * and keep a manual, append-only contact and reply log around it.
 *
 * The rules this module enforces, because each one is a way the note could become a lie or a blast:
 *
 *   1. **A seller is a payee, not a hostname.** The sweep's primary `payTo` is the identity; alias hosts sharing
 *      one payee are one seller, and identical `(transfers7d, income7dUsd, payers7d)` observations collapse to
 *      one (the same rule #809's `derivePayeeMarket` uses). A seller is never contacted twice through two of
 *      its own hostnames.
 *   2. **Every number is derived, never typed.** `transfers7d` and `payers7d` re-derive from the dated volume
 *      capture; `top1Share` re-derives from the committed payer-concentration sample when the payee is in it,
 *      is 100% only when the capture reports a single payer, and is `not measured` otherwise — never zero and
 *      never invented. The note carries the window and the sample size beside the figure.
 *   3. **The send is manual and capped at 50.** Nothing here opens a socket or sends mail. A batch is at most
 *      50 uncontacted sellers; the log names the sending identity before a contact can be recorded, because
 *      the row's gate is identity (it speaks for the project to third parties).
 *   4. **No seller is contacted twice.** The log is append-only and the resolver checks the payee and every
 *      alias host across every campaign before recording a contact. Replies attach to an existing contact.
 *   5. **Reply rate is recorded, not remembered.** `replied / sent` is computed from the log per campaign and
 *      per batch, with n beside it; zero sent is `null` ("no notes sent"), never `0.0%`.
 */

import { normaliseAddress, observationKey } from "./market-payees.mjs";

export const SELLER_OUTREACH_SCHEMA = "paystage-seller-outreach/v1";
export const REPLY_RATE_SCHEMA = "paystage-seller-outreach-reply-rate/v1";
export const TOP_N = 50;
export const BATCH_SIZE = 50;
export const DEFAULT_CAMPAIGN = "seller-note-v1";
export const PRIOR_CAMPAIGN = "correction-2026-12-01";
export const NOTE_CHANNEL_LINK = "https://402board.com/?channel=seller-note";
export const REPLY_STATUSES = ["replied", "bounced", "declined"];

const finite = (value) => (typeof value === "number" && Number.isFinite(value) ? value : 0);
const round2 = (value) => Math.round(value * 100) / 100;
const lower = (value) => (typeof value === "string" ? value.trim().toLowerCase() : "");

/** Whole count with thousands separators, or "not measured" for a null. Never 0 for a missing value. */
export function formatCount(value) {
  if (value === null || value === undefined || !Number.isFinite(value)) return "not measured";
  return value.toLocaleString("en-US");
}

/** A share to one decimal; null is "not measured", never "0.0%". */
export function formatPercent(value) {
  if (value === null || value === undefined || !Number.isFinite(value)) return "not measured";
  return `${(value * 100).toFixed(1)}%`;
}

/** Extract a hostname from a bare host or an http(s) URL, lower-cased. */
export function hostOf(value) {
  const raw = String(value ?? "").trim().toLowerCase();
  if (!raw) return "";
  try {
    return new URL(raw).hostname.toLowerCase();
  } catch {
    return raw.replace(/^https?:\/\//, "").split("/")[0].toLowerCase();
  }
}

/** The concentration sample app (measured) that belongs to a seller, if any. */
function concentrationForSeller(group, concentration) {
  const apps = Array.isArray(concentration?.apps) ? concentration.apps : [];
  const measured = apps.filter((app) => app && app.status === "measured" && Number.isFinite(app.topPayerShare));
  for (const app of measured) {
    const payout = normaliseAddress(app.payoutAddress);
    if (payout && group.payee === payout) return app;
    if (payout && group.advertisedPayees.has(payout)) return app;
    const appHosts = [app.host, ...(Array.isArray(app.aliasHosts) ? app.aliasHosts : [])].map(hostOf).filter(Boolean);
    if (appHosts.some((host) => group.hosts.has(host))) return app;
  }
  return null;
}

/** `top1Share` is either a measured 6-hour sample share, a provable 100% for one payer, or not measured. */
export function top1ShareFor(group, concentration) {
  const app = concentrationForSeller(group, concentration);
  if (app) {
    return {
      status: "measured",
      value: app.topPayerShare,
      percent: formatPercent(app.topPayerShare),
      window: concentration?.window?.label ?? null,
      distinctPayers: app.distinctPayers ?? null,
      measuredAt: concentration?.generatedAt ?? null,
      source: "apps/console/src/lib/market-payer-concentration.generated.json",
      reason: null,
    };
  }
  const observations = group.observations;
  if (observations.length === 1 && observations[0].payers7d === 1 && observations[0].transfers7d > 0) {
    return {
      status: "derived",
      value: 1,
      percent: "100.0%",
      window: "7 days",
      distinctPayers: 1,
      measuredAt: null,
      source: "apps/console/src/lib/market-payees.volume.json",
      reason: "the capture reports one payer wallet for the only observation, so one payer is 100% of transfers",
    };
  }
  const unmeasuredApp = (Array.isArray(concentration?.apps) ? concentration.apps : []).find(
    (app) => app && app.status !== "measured" && (normaliseAddress(app.payoutAddress) === group.payee || hostOf(app.host) === hostOf(group.primaryHost)),
  );
  return {
    status: "not measured",
    value: null,
    percent: "not measured",
    window: null,
    distinctPayers: null,
    measuredAt: null,
    source: "apps/console/src/lib/market-payer-concentration.generated.json",
    reason: unmeasuredApp?.reason ?? "the payer-concentration sample covers the top 10 by income only and did not measure this payee",
  };
}

function representativeHost(hostRows, hosts) {
  const sorted = [...hosts].sort((a, b) => {
    const at = finite(hostRows.get(a)?.transfers7d);
    const bt = finite(hostRows.get(b)?.transfers7d);
    return bt - at || a.localeCompare(b);
  });
  return sorted[0];
}

/**
 * Rank every seller (one row per distinct primary payee) by de-duplicated 7-day transfers.
 * Ties break on the payee address so the ranking and the note order are deterministic.
 */
export function rankSellers(payeeSweep, volumeCapture, concentration = null) {
  if (!payeeSweep || !Array.isArray(payeeSweep.rows)) throw new Error("seller-outreach: the payee sweep has no rows");
  if (!volumeCapture || !Array.isArray(volumeCapture.rows)) throw new Error("seller-outreach: the volume capture has no rows");

  const volumeByHost = new Map();
  for (const row of volumeCapture.rows) {
    if (!row || typeof row.host !== "string") continue;
    volumeByHost.set(hostOf(row.host), row);
  }

  const groups = new Map();
  for (const sweepRow of payeeSweep.rows) {
    if (!sweepRow || typeof sweepRow.host !== "string") continue;
    const host = hostOf(sweepRow.host);
    const volume = volumeByHost.get(host);
    if (!volume) continue;

    const advertised = Array.isArray(sweepRow.payees) ? sweepRow.payees.map(normaliseAddress).filter(Boolean) : [];
    const rawPayees = Array.isArray(sweepRow.payToAll) ? sweepRow.payToAll : [];
    const publishesZero = rawPayees.some((value) => typeof value === "string" && /^0x0{40}$/i.test(value.trim()));
    if (publishesZero) continue;

    const primary = normaliseAddress(sweepRow.payTo) ?? (advertised.length === 1 ? advertised[0] : null);
    if (primary === null) continue;

    if (!groups.has(primary)) {
      groups.set(primary, { payee: primary, hosts: new Set(), hostRows: new Map(), observations: new Map(), incomes: new Set(), advertisedPayees: new Set() });
    }
    const group = groups.get(primary);
    group.hosts.add(host);
    group.hostRows.set(host, volume);
    for (const address of advertised) group.advertisedPayees.add(address);
    group.observations.set(observationKey(volume), {
      host,
      transfers7d: finite(volume.transfers7d),
      income7dUsd: finite(volume.income7dUsd),
      payers7d: finite(volume.payers7d),
    });
    group.incomes.add(finite(volume.income7dUsd));
  }

  const ranked = [...groups.values()]
    .map((group) => {
      const observations = [...group.observations.values()];
      const hosts = [...group.hosts].sort((a, b) => a.localeCompare(b));
      const primaryHost = representativeHost(group.hostRows, group.hosts);
      const transfers7d = observations.reduce((sum, observation) => sum + observation.transfers7d, 0);
      const payers7d = observations.reduce((sum, observation) => sum + observation.payers7d, 0);
      const income7dUsd = round2([...group.incomes].reduce((sum, value) => sum + value, 0));
      const normalizedGroup = { ...group, primaryHost, observations };
      return {
        payee: group.payee,
        primaryHost,
        hosts,
        hostCount: hosts.length,
        observationCount: observations.length,
        transfers7d,
        payers7d,
        income7dUsd,
        top1Share: top1ShareFor(normalizedGroup, concentration),
      };
    })
    .sort((a, b) => b.transfers7d - a.transfers7d || a.payee.localeCompare(b.payee))
    .map((seller, index) => ({ rank: index + 1, ...seller }));

  return ranked;
}

/** The `n` rows the outreach starts with — top 50 by de-duplicated 7-day transfers. */
export function topSellers(ranked, n = TOP_N) {
  return ranked.slice(0, n);
}

function hostsPhrase(seller) {
  if (seller.hostCount <= 1) return seller.primaryHost;
  if (seller.hostCount <= 3) return seller.hosts.join(", ");
  return `${seller.hosts.slice(0, 3).join(", ")} and ${seller.hostCount - 3} more hostnames`;
}

/** Render the one-page note. Plain text, signed as the project (never a person), with a channelled link. */
export function renderSellerNote(seller, { captureAt = null } = {}) {
  const walletWord = seller.payers7d === 1 ? "wallet" : "wallets";
  const subject = `${seller.primaryHost}: ${formatCount(seller.payers7d)} distinct payer ${walletWord} in the last 7 days`;
  const top1 = seller.top1Share;
  const windowLabel = top1.window ? `${String(top1.window).replace(/^(\d+) hours$/, "$1-hour")} on-chain sample` : "on-chain sample";
  const top1Line =
    top1.status === "not measured"
      ? "not measured yet for this payee"
      : top1.status === "derived"
        ? `${top1.percent} of transfers (one payer wallet in the 7-day capture)`
        : `${top1.percent} of transfers (${windowLabel}, ${formatCount(top1.distinctPayers)} payer ${Number(top1.distinctPayers) === 1 ? "wallet" : "wallets"})`;
  const windowSentence = captureAt ? ` The capture window ends ${captureAt}.` : "";
  const field = (label, value) => `  ${label.padEnd(24)}${value}`;
  const body = [
    "Hello,",
    "",
    "We run 402board, an index of x402 sellers built from the payee addresses published in PAYMENT-REQUIRED challenges.",
    `We read your challenge for ${hostsPhrase(seller)} and joined that payee to the week's volume capture.${windowSentence}`,
    "",
    "What we can see about your business:",
    field("Payee:", seller.payee),
    field("Transfers (7 days):", formatCount(seller.transfers7d)),
    field(`Distinct payer ${walletWord}:`, formatCount(seller.payers7d)),
    field("Top-1 payer share:", top1Line),
    "",
    "The number a seller cannot see from its own challenge is how many distinct payer wallets paid, and how concentrated they are.",
    "That is what this note is for, and there is no ask beyond a reply: does this match what you see, and is there a number you wish the board showed?",
    "",
    "— the project team",
    NOTE_CHANNEL_LINK,
  ].join("\n");
  return { subject, body };
}

/** The committed note block: top 50 sellers, every number tied to its input and window. */
export function buildOutreachArtefact(payeeSweep, volumeCapture, concentration = null) {
  const ranked = rankSellers(payeeSweep, volumeCapture, concentration);
  const captureAt = volumeCapture?.capture?.at ?? null;
  const notes = topSellers(ranked).map((seller) => ({
    rank: seller.rank,
    payee: seller.payee,
    primaryHost: seller.primaryHost,
    hosts: seller.hosts,
    hostCount: seller.hostCount,
    observationCount: seller.observationCount,
    transfers7d: seller.transfers7d,
    payers7d: seller.payers7d,
    income7dUsd: seller.income7dUsd,
    top1Share: seller.top1Share,
    ...renderSellerNote(seller, { captureAt }),
  }));
  const measured = notes.filter((note) => note.top1Share.status === "measured" || note.top1Share.status === "derived").length;
  return {
    schema: SELLER_OUTREACH_SCHEMA,
    sources: {
      payeeSweep: {
        file: "apps/console/src/lib/payee-sweep.generated.json",
        sweepDate: payeeSweep?.sweepDate ?? null,
        at: payeeSweep?.at ?? null,
      },
      volume: {
        file: "apps/console/src/lib/market-payees.volume.json",
        captureAt,
        captureSource: volumeCapture?.capture?.source ?? null,
        captureRows: volumeCapture?.capture?.rows ?? null,
        window: "7 days",
      },
      concentration: {
        file: "apps/console/src/lib/market-payer-concentration.generated.json",
        present: concentration !== null && concentration !== undefined,
        generatedAt: concentration?.generatedAt ?? null,
        window: concentration?.window?.label ?? null,
        sample: concentration?.sample ?? null,
      },
    },
    ranking: {
      by: "transfers7d",
      unit: "one row per distinct primary payee; identical observations on alias hosts collapse to one",
      topN: TOP_N,
      sellersRanked: ranked.length,
    },
    summary: {
      notes: notes.length,
      distinctPayees: new Set(notes.map((note) => note.payee)).size,
      top1Measured: notes.filter((note) => note.top1Share.status === "measured").length,
      top1Derived: notes.filter((note) => note.top1Share.status === "derived").length,
      top1NotMeasured: notes.filter((note) => note.top1Share.status === "not measured").length,
      withTop1Share: measured,
      captureAt,
    },
    notes,
  };
}

/** Validate that a built artefact still carries all four derived fields and 50 unique sellers. */
export function validateOutreachArtefact(artefact) {
  const problems = [];
  if (!artefact || typeof artefact !== "object") return ["artefact is not an object"];
  if (artefact.schema !== SELLER_OUTREACH_SCHEMA) problems.push(`schema is ${JSON.stringify(artefact.schema)}, not ${SELLER_OUTREACH_SCHEMA}`);
  if (!Array.isArray(artefact.notes)) return [...problems, "notes is not an array"];
  if (artefact.notes.length !== TOP_N) problems.push(`notes has ${artefact.notes.length} rows, not ${TOP_N}`);
  const seen = new Set();
  artefact.notes.forEach((note, index) => {
    const at = `note ${index + 1}`;
    if (note.rank !== index + 1) problems.push(`${at}: rank ${note.rank} is not ${index + 1}`);
    if (typeof note.payee !== "string" || !note.payee) problems.push(`${at}: no payee address`);
    if (seen.has(note.payee)) problems.push(`${at}: duplicate payee ${note.payee}`);
    seen.add(note.payee);
    for (const key of ["transfers7d", "payers7d"]) {
      if (!Number.isFinite(note[key]) || note[key] < 0) problems.push(`${at}: ${key} is not a finite count`);
    }
    if (!note.top1Share || typeof note.top1Share !== "object") problems.push(`${at}: no top1Share block`);
    if (!note.subject || !note.body) problems.push(`${at}: missing subject or body`);
    if (typeof note.body === "string") {
      if (!note.body.includes(note.payee)) problems.push(`${at}: body does not name the payee`);
      if (!note.body.includes(formatCount(note.transfers7d))) problems.push(`${at}: body does not carry the transfer count`);
      if (!note.body.includes(formatCount(note.payers7d))) problems.push(`${at}: body does not carry the payer count`);
      if (!note.body.includes(note.top1Share.percent)) problems.push(`${at}: body does not carry the top-1 share or its not-measured label`);
      if (!note.body.includes("?channel=seller-note")) problems.push(`${at}: outbound link has no channel`);
      if (/\b(buyers?|customers?|users?)\b/i.test(note.body)) problems.push(`${at}: a payer count is described as a buyer/customer/user`);
    }
  });
  const topRow = artefact.notes[0];
  if (!topRow) return problems;
  if (typeof artefact.summary?.notes !== "number" || artefact.summary.notes !== artefact.notes.length) problems.push("summary.notes does not match the rows");
  return problems;
}

export function formatNotesMarkdown(artefact) {
  const lines = [
    "# Seller outreach notes — top 50 sellers by 7-day transfers",
    "",
    `Generated from \`apps/console/src/lib/payee-sweep.generated.json\` (sweep ${artefact.sources.payeeSweep.sweepDate ?? "dated"}) and \`apps/console/src/lib/market-payees.volume.json\` (capture ${artefact.sources.volume.captureAt ?? "dated"}).`,
    `Ranking: ${artefact.ranking.unit}. Top-1 payer share comes from the ${artefact.sources.concentration.window ?? "on-chain"} payer-concentration sample where measured, and is marked not measured otherwise.`,
    "",
    "**Manual send only: at most 50 hand-sent notes per batch, nothing is sent by this repo. The operator must name the sending identity in the reply log before recording a send.**",
    "",
    "Run `node scripts/gen-seller-outreach.mjs --queue` for the next uncontacted batch; log each manual send with `node scripts/seller-outreach-log.mjs --sent ...`.",
    "",
  ];
  for (const note of artefact.notes) {
    lines.push(`---`, ``, `## ${note.rank}. ${note.primaryHost} — ${note.payee}`, ``, `**Subject:** ${note.subject}`, ``, "```text", note.body, "```", "");
  }
  return `${lines.join("\n").trim()}\n`;
}

function entryHosts(entry) {
  if (Array.isArray(entry.hosts) && entry.hosts.length > 0) return entry.hosts.map(hostOf).filter(Boolean);
  return entry.seller ? [hostOf(entry.seller)].filter(Boolean) : [];
}

function entryPayee(entry) {
  return normaliseAddress(entry.payee);
}

export function isContactEntry(entry) {
  return Boolean(entry) && (entry.type === "contact" || (entry.type === undefined && entry.status === "sent"));
}

export function isReplyEntry(entry) {
  return Boolean(entry) && entry.type === "reply";
}

function sameIdentity(a, b) {
  const ap = entryPayee(a);
  const bp = entryPayee(b);
  if (ap && bp && ap === bp) return true;
  const ah = entryHosts(a);
  const bh = new Set(entryHosts(b));
  if (ah.some((host) => bh.has(host))) return true;
  const as = hostOf(a.seller);
  const bs = hostOf(b.seller);
  return Boolean(as && bs && as === bs);
}

function identityForRef(ranked, ref) {
  const query = lower(ref);
  const asHost = hostOf(ref);
  const seller = (ranked ?? []).find(
    (row) => row.payee === query || row.payee === (hostOf(ref) && normaliseAddress(ref)) || row.hosts.includes(query) || row.hosts.includes(asHost),
  );
  if (seller) {
    return { seller: seller.primaryHost, payee: seller.payee, hosts: seller.hosts, known: true, rank: seller.rank };
  }
  const clean = /^https?:\/\//i.test(String(ref ?? "")) ? asHost : query;
  if (!clean) throw new Error("seller-outreach: no seller reference was given");
  return { seller: clean, payee: null, hosts: [clean], known: false, rank: null };
}

/** Parse the append-only JSONL log; a malformed line is an error, never silently skipped. */
export function parseLog(text) {
  const entries = [];
  for (const [index, line] of String(text ?? "").split("\n").entries()) {
    if (line.trim() === "") continue;
    let parsed;
    try {
      parsed = JSON.parse(line);
    } catch (error) {
      throw new Error(`seller-outreach: log line ${index + 1} is not JSON — ${error instanceof Error ? error.message : String(error)}`);
    }
    if (!parsed || typeof parsed !== "object") throw new Error(`seller-outreach: log line ${index + 1} is not an object`);
    entries.push(parsed);
  }
  return entries;
}

export function serialiseLog(entries) {
  return entries.map((entry) => JSON.stringify(entry)).join("\n") + (entries.length ? "\n" : "");
}

/** True when any contact record already names this seller — payee, any alias host, or the hostname itself. */
export function alreadyContacted(entries, identity) {
  const contacts = entries.filter(isContactEntry);
  const candidate = {
    seller: identity.seller,
    payee: identity.payee,
    hosts: identity.hosts,
  };
  return contacts.some((contact) => sameIdentity(contact, candidate));
}

/** Sellers in the ranked pool that have never been contacted, in rank order. */
export function uncontactedSellers(ranked, entries) {
  return ranked.filter(
    (seller) => !alreadyContacted(entries, { seller: seller.primaryHost, payee: seller.payee, hosts: seller.hosts }),
  );
}

/**
 * The next manual batch: at most 50 uncontacted sellers, in rank order. A limit over 50 is refused —
 * "50 at a time" is the rule, not a default.
 */
export function selectBatch(ranked, entries, { limit = BATCH_SIZE } = {}) {
  if (!Number.isInteger(limit) || limit < 1) throw new Error("seller-outreach: --limit must be a positive integer");
  if (limit > BATCH_SIZE) {
    throw new Error(`seller-outreach: the send is ${BATCH_SIZE} at a time; --limit ${limit} is refused`);
  }
  return uncontactedSellers(ranked, entries).slice(0, limit);
}

/** Validate and append a manual `sent` contact. The sending identity is required (row gate: identity). */
export function logSent(entries, ranked, { sellerRef, channel, url, identity, note = null, campaign = DEFAULT_CAMPAIGN, at = new Date().toISOString() }) {
  if (!sellerRef) throw new Error("seller-outreach: --seller is required");
  if (!channel || !String(channel).trim()) throw new Error("seller-outreach: --channel is required — a manual send must name the channel used");
  if (!url || !/^(https?:\/\/|mailto:)/i.test(String(url))) throw new Error("seller-outreach: --url must be a public http(s) or mailto link to the contact");
  if (!identity || !String(identity).trim()) {
    throw new Error("seller-outreach: --identity is required — the operator names the sending identity before a send is recorded");
  }
  if (Number.isNaN(Date.parse(at))) throw new Error("seller-outreach: --at must be an ISO timestamp");
  const target = identityForRef(ranked, sellerRef);
  if (alreadyContacted(entries, target)) {
    throw new Error(`seller-outreach: ${target.seller}${target.payee ? ` (${target.payee})` : ""} has already been contacted — no seller is contacted twice`);
  }
  const contactsInCampaign = entries.filter((entry) => isContactEntry(entry) && (entry.campaign ?? DEFAULT_CAMPAIGN) === campaign).length;
  const entry = {
    type: "contact",
    at: new Date(at).toISOString(),
    seller: target.seller,
    payee: target.payee,
    hosts: target.hosts,
    campaign,
    batch: Math.floor(contactsInCampaign / BATCH_SIZE) + 1,
    channel: String(channel).trim(),
    url: String(url).trim(),
    identity: String(identity).trim(),
    status: "sent",
    note: note === null || note === undefined ? null : String(note),
  };
  return { entries: [...entries, entry], entry };
}

/** Append a reply/bounce/decline to an existing `sent` contact; a reply cannot invent a contact. */
export function logReply(entries, ranked, { sellerRef, status, note = null, campaign = DEFAULT_CAMPAIGN, at = new Date().toISOString() }) {
  if (!sellerRef) throw new Error("seller-outreach: --seller is required");
  if (!REPLY_STATUSES.includes(status)) {
    throw new Error(`seller-outreach: --status must be one of ${REPLY_STATUSES.join(" | ")}`);
  }
  if (Number.isNaN(Date.parse(at))) throw new Error("seller-outreach: --at must be an ISO timestamp");
  const target = identityForRef(ranked, sellerRef);
  const contact = [...entries]
    .reverse()
    .find((entry) => isContactEntry(entry) && (entry.campaign ?? DEFAULT_CAMPAIGN) === campaign && sameIdentity(entry, target));
  if (!contact) {
    throw new Error(`seller-outreach: no sent contact for ${target.seller}${target.payee ? ` (${target.payee})` : ""} in campaign ${campaign} — log the send first`);
  }
  const entry = {
    type: "reply",
    at: new Date(at).toISOString(),
    seller: contact.seller,
    payee: contact.payee ?? null,
    hosts: contact.hosts ?? [contact.seller],
    campaign,
    batch: contact.batch ?? null,
    status,
    note: note === null || note === undefined ? null : String(note),
  };
  return { entries: [...entries, entry], entry };
}

function bucketSummary(contacts, replies) {
  let replied = 0;
  let bounced = 0;
  let declined = 0;
  for (const contact of contacts) {
    const ownReplies = replies.filter((reply) => (reply.campaign ?? DEFAULT_CAMPAIGN) === (contact.campaign ?? DEFAULT_CAMPAIGN) && sameIdentity(reply, contact));
    const latest = ownReplies.at(-1);
    if (latest?.status === "replied") replied += 1;
    else if (latest?.status === "bounced") bounced += 1;
    else if (latest?.status === "declined") declined += 1;
  }
  const sent = contacts.length;
  const replyRate = sent > 0 ? replied / sent : null;
  return {
    sent,
    replied,
    bounced,
    declined,
    noReply: sent - replied - bounced - declined,
    replyRate,
    replyRatePct: formatPercent(replyRate),
    replyRateDenominator: "sent contacts",
  };
}

/** Derive the recorded reply rate from the log, per campaign and per batch. Deterministic (no wall clock). */
export function buildReplyRate(entries, { currentCampaign = DEFAULT_CAMPAIGN } = {}) {
  const contacts = entries.filter(isContactEntry);
  const replies = entries.filter(isReplyEntry);
  const campaigns = [...new Set(contacts.map((contact) => contact.campaign ?? DEFAULT_CAMPAIGN))];
  if (!campaigns.includes(currentCampaign)) campaigns.push(currentCampaign);
  const blocks = campaigns.map((campaign) => {
    const campaignContacts = contacts.filter((contact) => (contact.campaign ?? DEFAULT_CAMPAIGN) === campaign);
    const campaignReplies = replies.filter((reply) => (reply.campaign ?? DEFAULT_CAMPAIGN) === campaign);
    const batches = [...new Set(campaignContacts.map((contact) => contact.batch ?? 1))]
      .sort((a, b) => a - b)
      .map((batch) => ({
        batch,
        ...bucketSummary(
          campaignContacts.filter((contact) => (contact.batch ?? 1) === batch),
          campaignReplies,
        ),
      }));
    return {
      campaign,
      ...bucketSummary(campaignContacts, campaignReplies),
      batches,
    };
  });
  const current = blocks.find((block) => block.campaign === currentCampaign) ?? {
    campaign: currentCampaign,
    ...bucketSummary([], []),
    batches: [],
  };
  const totalContacts = contacts;
  const allReplies = replies;
  const all = bucketSummary(totalContacts, allReplies);
  return {
    schema: REPLY_RATE_SCHEMA,
    at: entries.length ? entries.map((entry) => entry.at).filter(Boolean).sort().at(-1) ?? null : null,
    formula: "reply rate = replied / sent contacts; sent = unique contact records, replied = contact whose latest reply status is replied",
    batchSize: BATCH_SIZE,
    current,
    campaigns: blocks,
    overall: all,
  };
}

/** Problems a committed reply log or reply-rate record must not have. */
export function validateReplyLog(entries) {
  const problems = [];
  const contacts = entries.filter(isContactEntry);
  for (let i = 0; i < contacts.length; i += 1) {
    for (let j = i + 1; j < contacts.length; j += 1) {
      if (sameIdentity(contacts[i], contacts[j])) {
        problems.push(`duplicate contact for ${contacts[i].seller} (${contacts[i].payee ?? "no payee"}) at ${contacts[i].at} and ${contacts[j].at}`);
      }
    }
  }
  for (const entry of entries) {
    if (!entry.at || Number.isNaN(Date.parse(entry.at))) problems.push(`log entry has no readable at: ${JSON.stringify(entry.at)}`);
    if (isContactEntry(entry)) {
      for (const key of ["seller", "channel", "url", "identity"]) {
        if (!entry[key]) problems.push(`contact ${entry.seller ?? "?"} is missing ${key}`);
      }
      if (entry.status !== "sent") problems.push(`contact ${entry.seller ?? "?"} has status ${JSON.stringify(entry.status)}, expected sent`);
    } else if (isReplyEntry(entry)) {
      if (!REPLY_STATUSES.includes(entry.status)) problems.push(`reply ${entry.seller ?? "?"} has invalid status ${JSON.stringify(entry.status)}`);
      const contact = contacts.find(
        (candidate) => (candidate.campaign ?? DEFAULT_CAMPAIGN) === (entry.campaign ?? DEFAULT_CAMPAIGN) && sameIdentity(candidate, entry),
      );
      if (!contact) problems.push(`reply for ${entry.seller ?? "?"} has no matching sent contact`);
    } else {
      problems.push(`log entry has unknown type ${JSON.stringify(entry.type)}`);
    }
  }
  return problems;
}
