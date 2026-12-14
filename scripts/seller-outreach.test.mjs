/**
 * #1154 — the seller outreach kit's promises, pinned offline.
 *
 *   1. a seller is a payee: alias hosts collapse, the zero address is not a seller, and every note carries the
 *      payee, the 7-day transfers, the distinct payer count and the top-1 share or its `not measured` state;
 *   2. the send is manual and 50 at a time: a batch over 50 is refused and the queue never offers a contacted
 *      seller again, even through another alias host or another campaign;
 *   3. a contact needs the operator's named sending identity, and a second contact for the same payee is refused;
 *   4. a reply attaches to an existing sent contact and the reply rate is derived and recorded per campaign/batch;
 *   5. the committed notes, reply log and reply-rate record all re-derive from the committed inputs.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import {
  BATCH_SIZE,
  DEFAULT_CAMPAIGN,
  PRIOR_CAMPAIGN,
  TOP_N,
  alreadyContacted,
  buildOutreachArtefact,
  buildReplyRate,
  formatNotesMarkdown,
  logReply,
  logSent,
  parseLog,
  rankSellers,
  renderSellerNote,
  selectBatch,
  serialiseLog,
  topSellers,
  uncontactedSellers,
  validateOutreachArtefact,
  validateReplyLog,
} from "./lib/seller-outreach.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const read = (relative) => JSON.parse(readFileSync(join(ROOT, relative), "utf8"));

const ZERO = "0x0000000000000000000000000000000000000000";
const A = "0xaaa0000000000000000000000000000000000001";
const B = "0xbbb0000000000000000000000000000000000002";
const C = "0xccc0000000000000000000000000000000000003";

const sweepRow = (overrides = {}) => ({
  host: "a.example",
  payees: [A],
  payTo: A,
  payToAll: [A],
  noAddressCause: null,
  ...overrides,
});
const volumeRow = (host, transfers7d, income7dUsd, payers7d = 1) => ({ host, transfers7d, income7dUsd, payers7d });

function smallInputs() {
  const sweep = {
    rows: [
      sweepRow({ host: "one.alias.example" }),
      sweepRow({ host: "two.alias.example" }),
      sweepRow({ host: "multi.example", payees: [B, C], payTo: B, payToAll: [B, C] }),
      sweepRow({ host: "zero.example", payees: [], payTo: null, payToAll: [ZERO], noAddressCause: "zero_address" }),
      sweepRow({ host: "unjoined.example", payees: [], payTo: null, payToAll: [] }),
    ],
  };
  const volume = {
    schema: "paystage-market-payees.volume/v1",
    capture: { at: "2026-12-05" },
    rows: [
      volumeRow("one.alias.example", 500, 20, 10),
      volumeRow("two.alias.example", 500, 20, 10),
      volumeRow("multi.example", 900, 30, 4),
      volumeRow("zero.example", 9_000, 900, 100),
      volumeRow("unjoined.example", 1, 1, 1),
    ],
  };
  return { sweep, volume };
}

test("a seller is one payee: aliases collapse, zero address is not a seller, and ranking is by transfers", () => {
  const { sweep, volume } = smallInputs();
  const ranked = rankSellers(sweep, volume, null);
  assert.equal(ranked.length, 2, "two payees from four joined hosts; the zero address and unjoined host are not sellers");
  assert.equal(ranked[0].payee, B);
  assert.equal(ranked[0].transfers7d, 900);
  assert.equal(ranked[0].payers7d, 4);
  assert.equal(ranked[0].hostCount, 1);
  assert.equal(ranked[1].payee, A);
  assert.equal(ranked[1].transfers7d, 500, "the identical observation on two alias hostnames is one observation, not 1,000");
  assert.equal(ranked[1].payers7d, 10);
  assert.equal(ranked[1].hostCount, 2);
  assert.deepEqual(ranked[1].hosts, ["one.alias.example", "two.alias.example"]);
  assert.equal(ranked[1].top1Share.status, "not measured");
  assert.equal(ranked[1].top1Share.value, null);
});

test("top-1 share is joined from the measured sample, derived only for one payer, and never invented", () => {
  const { sweep, volume } = smallInputs();
  const concentration = {
    generatedAt: "2026-12-05T10:03:30.363Z",
    window: { label: "6 hours" },
    apps: [
      { host: "one.alias.example", aliasHosts: [], payoutAddress: "0xAAA0000000000000000000000000000000000001", status: "measured", topPayerShare: 0.25, distinctPayers: 8 },
      { host: "solo.example", payoutAddress: null, status: "not measured", topPayerShare: null, distinctPayers: null, reason: "not measured — no payout address in committed source" },
    ],
  };
  const ranked = rankSellers(sweep, volume, concentration);
  const a = ranked.find((row) => row.payee === A);
  assert.equal(a.top1Share.status, "measured");
  assert.equal(a.top1Share.value, 0.25);
  assert.equal(a.top1Share.percent, "25.0%");
  assert.equal(a.top1Share.window, "6 hours");
  assert.equal(a.top1Share.distinctPayers, 8);

  // One payer in the capture is provably 100% of transfers, even outside the on-chain sample.
  const single = rankSellers(
    { rows: [sweepRow({ host: "solo.example", payees: [C], payTo: C, payToAll: [C] })] },
    { capture: { at: "2026-12-05" }, rows: [volumeRow("solo.example", 12, 1, 1)] },
    concentration,
  )[0];
  assert.equal(single.top1Share.status, "derived");
  assert.equal(single.top1Share.value, 1);
  assert.equal(single.top1Share.percent, "100.0%");

  const unmeasured = rankSellers(
    { rows: [sweepRow({ host: "solo.example", payees: [C], payTo: C, payToAll: [C] })] },
    { capture: { at: "2026-12-05" }, rows: [volumeRow("solo.example", 12, 1, 3)] },
    concentration,
  )[0];
  assert.equal(unmeasured.top1Share.status, "not measured");
  assert.equal(unmeasured.top1Share.value, null);
  assert.equal(unmeasured.top1Share.percent, "not measured");
});

test("a note carries payee, transfers, payers and top-1 share (or not measured), signed by the project, with a channelled link", () => {
  const { sweep, volume } = smallInputs();
  const seller = rankSellers(sweep, volume, null).find((row) => row.payee === A);
  const note = renderSellerNote(seller, { captureAt: "2026-12-05" });
  assert.match(note.subject, /10 distinct payer wallets/);
  for (const fragment of [A, "500", "10", "not measured yet for this payee", "2026-12-05", "— the project team", "?channel=seller-note"]) {
    assert.ok(note.body.includes(fragment), `note body missing ${JSON.stringify(fragment)}`);
  }
  assert.ok(!/\b(buyers?|customers?|users?)\b/i.test(note.body), "a payer count may not be called buyers, customers or users");
  assert.ok(!/send|blast/i.test(note.subject), "the note subject is a finding, not a blast");
});

test("a batch is at most 50 uncontacted sellers and never repeats a seller or alias", () => {
  const { sweep, volume } = smallInputs();
  const ranked = rankSellers(sweep, volume, null);
  const entries = [
    {
      type: "contact",
      at: "2026-12-01T00:00:00.000Z",
      seller: "two.alias.example",
      payee: A,
      hosts: ["one.alias.example", "two.alias.example"],
      campaign: "prior",
      batch: 1,
      channel: "email",
      url: "https://example.com/",
      identity: "team@example.com",
      status: "sent",
    },
  ];
  assert.equal(alreadyContacted(entries, { seller: "one.alias.example", payee: A, hosts: ["one.alias.example"] }), true, "an alias host is the same seller");
  assert.deepEqual(uncontactedSellers(ranked, entries).map((row) => row.payee), [B]);
  assert.equal(selectBatch(ranked, entries, { limit: 50 }).length, 1);
  assert.throws(() => selectBatch(ranked, [], { limit: 51 }), /50 at a time/);
  assert.throws(() => selectBatch(ranked, [], { limit: 0 }), /positive integer/);

  // A full synthetic pool: 60 uncontacted sellers, a batch returns exactly 50 and ranks 51+ are not silently lost.
  const manySweep = { rows: Array.from({ length: 60 }, (_, i) => sweepRow({ host: `s${i}.example`, payees: [`0x${String(i + 1).padStart(40, "0")}`], payTo: `0x${String(i + 1).padStart(40, "0")}` })) };
  const manyVolume = { capture: { at: "2026-12-05" }, rows: Array.from({ length: 60 }, (_, i) => volumeRow(`s${i}.example`, 1_000 - i, 10, 2)) };
  const many = rankSellers(manySweep, manyVolume, null);
  assert.equal(selectBatch(many, [], {}).length, BATCH_SIZE);
  assert.equal(uncontactedSellers(many, []).length, 60);
});

test("logging a send needs the operator's sending identity, channel and url, and refuses a second contact", () => {
  const { sweep, volume } = smallInputs();
  const ranked = rankSellers(sweep, volume, null);
  const base = {
    sellerRef: "one.alias.example",
    channel: "email",
    url: "https://one.alias.example/",
    identity: "the project team via team@paystage.xyz",
    at: "2026-12-14T00:00:00.000Z",
  };
  assert.throws(() => logSent([], ranked, { ...base, identity: "" }), /identity is required/);
  assert.throws(() => logSent([], ranked, { ...base, channel: "" }), /channel is required/);
  assert.throws(() => logSent([], ranked, { ...base, url: "not-a-link" }), /public http/);
  const first = logSent([], ranked, base);
  assert.equal(first.entry.payee, A);
  assert.equal(first.entry.batch, 1);
  assert.equal(first.entry.status, "sent");
  assert.equal(first.entry.campaign, DEFAULT_CAMPAIGN);
  assert.throws(() => logSent(first.entries, ranked, { ...base, sellerRef: "two.alias.example" }), /already been contacted/);
  assert.throws(() => logSent(first.entries, ranked, { ...base, sellerRef: A }), /already been contacted/);
});

test("batch numbers advance by 50 and the reply rate is replied/sent per campaign and batch", () => {
  const contacts = [];
  const rank = (i) => {
    const payee = `0x${String(i).padStart(40, "0")}`;
    return { rank: i, payee, primaryHost: `s${i}.example`, hosts: [`s${i}.example`] };
  };
  const ranked = Array.from({ length: 52 }, (_, i) => rank(i + 1));
  let entries = [];
  for (let i = 1; i <= 51; i += 1) {
    const result = logSent(entries, ranked, {
      sellerRef: `s${i}.example`,
      channel: "email",
      url: `https://s${i}.example/`,
      identity: "team@paystage.xyz",
      at: `2026-12-14T00:${String(i).padStart(2, "0")}:00.000Z`,
    });
    entries = result.entries;
    if (i === 1 || i === 2 || i === 50 || i === 51) contacts.push(result.entry.batch);
  }
  assert.deepEqual(contacts, [1, 1, 1, 2], "the 51st contact opens batch 2");
  assert.equal(entries.filter((entry) => entry.type === "contact").length, 51);
  assert.throws(
    () => logReply(entries, ranked, { sellerRef: "s52.example", status: "replied" }),
    /no sent contact/,
  );
  entries = logReply(entries, ranked, { sellerRef: "s1.example", status: "replied", at: "2026-12-14T02:00:00.000Z" }).entries;
  entries = logReply(entries, ranked, { sellerRef: "s2.example", status: "bounced", at: "2026-12-14T02:00:00.000Z" }).entries;
  entries = logReply(entries, ranked, { sellerRef: "s3.example", status: "declined", at: "2026-12-14T02:00:00.000Z" }).entries;
  const rate = buildReplyRate(entries, { currentCampaign: DEFAULT_CAMPAIGN });
  assert.equal(rate.current.sent, 51);
  assert.equal(rate.current.replied, 1);
  assert.equal(rate.current.bounced, 1);
  assert.equal(rate.current.declined, 1);
  assert.equal(rate.current.replyRate, 1 / 51);
  assert.equal(rate.current.replyRatePct, "2.0%");
  assert.equal(rate.current.batches.length, 2);
  assert.equal(rate.current.batches[0].sent, 50);
  assert.equal(rate.current.batches[1].sent, 1);
  assert.equal(rate.overall.sent, 51);
  assert.equal(rate.overall.replied, 1);
  assert.deepEqual(validateReplyLog(entries), []);
});

test("a campaign with no sends records null, not 0.0%, and a duplicate contact in the log is refused", () => {
  const rate = buildReplyRate([], { currentCampaign: DEFAULT_CAMPAIGN });
  assert.equal(rate.current.sent, 0);
  assert.equal(rate.current.replyRate, null);
  assert.equal(rate.current.replyRatePct, "not measured");

  const contact = {
    type: "contact",
    at: "2026-12-14T00:00:00.000Z",
    seller: "a.example",
    payee: A,
    hosts: ["a.example", "alias.example"],
    campaign: DEFAULT_CAMPAIGN,
    batch: 1,
    channel: "email",
    url: "https://a.example/",
    identity: "team@paystage.xyz",
    status: "sent",
  };
  const duplicate = { ...contact, seller: "alias.example", hosts: ["alias.example"] };
  const problems = validateReplyLog([contact, duplicate]);
  assert.ok(problems.some((problem) => /duplicate contact/.test(problem)));
  const parsed = parseLog(serialiseLog([contact]));
  assert.equal(parsed.length, 1);
  assert.throws(() => parseLog("{not json}"), /not JSON/);
});

test("the committed notes, reply log and reply-rate record re-derive from the committed inputs", () => {
  const sweep = read("apps/console/src/lib/payee-sweep.generated.json");
  const volume = read("apps/console/src/lib/market-payees.volume.json");
  const concentration = read("apps/console/src/lib/market-payer-concentration.generated.json");
  const artefact = buildOutreachArtefact(sweep, volume, concentration);
  const committed = read("docs/outreach/seller-notes.generated.json");
  assert.deepEqual(committed, artefact, "seller-notes.generated.json re-derives byte-for-byte");
  assert.equal(readFileSync(join(ROOT, "docs/outreach/top-50.md"), "utf8"), formatNotesMarkdown(artefact));
  assert.deepEqual(validateOutreachArtefact(committed), []);
  assert.equal(committed.notes.length, TOP_N);
  assert.equal(new Set(committed.notes.map((note) => note.payee)).size, TOP_N);

  const market = read("apps/console/src/lib/market-payees.generated.json");
  assert.deepEqual(
    committed.notes.map((note) => [note.payee, note.transfers7d]),
    market.payees.slice(0, TOP_N).map((row) => [row.address, row.transfers7d]),
    "the note ranking is the payee market's top 50 by transfers",
  );
  assert.equal(committed.notes[0].top1Share.status, "measured");
  assert.ok(committed.summary.top1Measured + committed.summary.top1Derived + committed.summary.top1NotMeasured === TOP_N);

  const entries = parseLog(readFileSync(join(ROOT, "docs/outreach/reply-log.jsonl"), "utf8"));
  assert.deepEqual(validateReplyLog(entries), []);
  const prior = entries.filter((entry) => entry.campaign === PRIOR_CAMPAIGN);
  assert.equal(prior.length, 4, "the four prior correction notes are kept so no seller is contacted twice");
  assert.ok(entries.every((entry) => entry.campaign !== DEFAULT_CAMPAIGN), "no current-campaign send is recorded without the operator's identity");
  const rate = buildReplyRate(entries, { currentCampaign: DEFAULT_CAMPAIGN });
  assert.deepEqual(read("docs/outreach/reply-rate.json"), rate, "reply-rate.json re-derives from the log");
  assert.equal(rate.current.sent, 0);
  assert.equal(rate.current.replyRate, null);

  // The queue is the top 50 uncontacted sellers, still capped at 50.
  const ranked = rankSellers(sweep, volume, concentration);
  const batch = selectBatch(ranked, entries, { limit: 50 });
  assert.equal(batch.length, 50);
  assert.equal(new Set(batch.map((row) => row.payee)).size, 50);
  assert.ok(batch.every((row) => !alreadyContacted(entries, { seller: row.primaryHost, payee: row.payee, hosts: row.hosts })));
  assert.ok(!batch.some((row) => prior.some((entry) => entry.payee === row.payee)), "prior contacts never return in the queue");
});
