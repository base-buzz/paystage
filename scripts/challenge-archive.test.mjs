/**
 * #1200 — the raw 402 challenge archive: dated, append-only, capped, queryable by host and date,
 * with a manifest that re-derives count/bytes/oldest entry per day, and a refusal when a probe
 * records a 402 without storing its challenge.
 *
 * Offline; every test uses its own temporary archive root.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  ARCHIVE_SCHEMA,
  MAX_CHALLENGE_BYTES,
  MANIFEST_SCHEMA,
  archiveChallenge,
  assertProbeChallengesArchived,
  auditChallengeArchive,
  auditProbeArtefact,
  pruneArchive,
  queryArchive,
  sha256Hex,
} from "./lib/challenge-archive.mjs";

const roots = [];
function freshRoot() {
  const root = mkdtempSync(join(tmpdir(), "paystage-challenge-archive-"));
  roots.push(root);
  return root;
}
process.on("exit", () => {
  for (const root of roots) {
    try {
      rmSync(root, { recursive: true, force: true });
    } catch {
      /* best effort cleanup */
    }
  }
});

const BODY = JSON.stringify({ x402Version: 2, accepts: [{ scheme: "exact", network: "eip155:8453", amount: "1000", payTo: "0xabc" }] });

test("a 402 challenge is stored verbatim in a dated directory, with only challenge headers", () => {
  const root = freshRoot();
  const headers = new Headers({
    "payment-required": "eyJ4NDAyVmVyc2lvbiI6Mn0=",
    "content-type": "application/json",
    "set-cookie": "session=secret",
    authorization: "Bearer secret",
  });
  const stored = archiveChallenge({
    root,
    host: "Example.COM",
    url: "https://example.com/paid",
    path: "/paid",
    method: "GET",
    status: 402,
    statusText: "Payment Required",
    headers,
    body: BODY,
    readAt: "2026-12-15T10:00:00.000Z",
    source: "test-probe",
  });

  assert.equal(stored.date, "2026-12-15");
  assert.equal(stored.sha256, sha256Hex(BODY));
  assert.match(stored.file, /^2026-12-15\/example\.com\/20261215T100000000Z-[0-9a-f]{8}\.json$/);
  assert.equal(stored.entry.schema, ARCHIVE_SCHEMA);
  assert.equal(stored.entry.status, 402);
  assert.equal(stored.entry.statusLine, "HTTP 402 Payment Required");
  assert.equal(stored.entry.body, BODY);
  assert.equal(stored.entry.bodySha256, sha256Hex(BODY));
  assert.equal(stored.entry.bodyIsJson, true);
  assert.equal(stored.entry.headers["payment-required"], "eyJ4NDAyVmVyc2lvbiI6Mn0=");
  assert.equal(stored.entry.headers["content-type"], "application/json");
  assert.equal(stored.entry.headers["set-cookie"], undefined);
  assert.equal(stored.entry.headers.authorization, undefined);

  assert.equal(auditChallengeArchive(root).ok, true);
  const found = queryArchive({ root, host: "example.com", date: "2026-12-15" });
  assert.equal(found.length, 1);
  assert.equal(found[0].body, BODY);
  assert.deepEqual(queryArchive({ root, host: "example.com", date: "2026-12-14" }), []);
  assert.deepEqual(queryArchive({ root, host: "other.example", date: "2026-12-15" }), []);
});

test("the directory is append-only: a second probe never overwrites the first entry", () => {
  const root = freshRoot();
  const input = {
    root,
    host: "same.example",
    url: "https://same.example/x",
    path: "/x",
    method: "POST",
    status: 402,
    headers: { "payment-required": "header" },
    body: BODY,
    readAt: "2026-12-15T10:00:00.000Z",
    source: "test-probe",
  };
  const first = archiveChallenge(input);
  const firstBytes = readFileSync(join(root, first.file), "utf8");
  const second = archiveChallenge(input);
  assert.notEqual(second.file, first.file);
  assert.notEqual(second.id, first.id);
  assert.equal(readFileSync(join(root, first.file), "utf8"), firstBytes, "the first entry's bytes are untouched");
  assert.equal(queryArchive({ root, host: "same.example", date: "2026-12-15" }).length, 2);
  const day = JSON.parse(readFileSync(join(root, "2026-12-15", "manifest.json"), "utf8"));
  assert.equal(day.count, 2);
});

test("manifests record count, bytes and the oldest entry per day, and re-derive from disk", () => {
  const root = freshRoot();
  const base = { root, url: "https://a.example/x", path: "/x", method: "GET", status: 402, headers: {}, source: "test-probe" };
  archiveChallenge({ ...base, host: "a.example", body: '{"n":1}', readAt: "2026-12-14T12:00:00.000Z" });
  const oldest = archiveChallenge({ ...base, host: "a.example", body: '{"n":2}', readAt: "2026-12-14T09:00:00.000Z" });
  archiveChallenge({ ...base, host: "b.example", body: '{"n":3}', readAt: "2026-12-15T08:30:00.000Z" });

  const top = JSON.parse(readFileSync(join(root, "manifest.json"), "utf8"));
  assert.equal(top.schema, MANIFEST_SCHEMA);
  assert.equal(top.days.length, 2);
  const day14 = top.days.find((day) => day.date === "2026-12-14");
  assert.equal(day14.count, 2);
  assert.equal(day14.oldestEntry.id, oldest.id);
  assert.equal(day14.oldestAt, "2026-12-14T09:00:00.000Z");
  const files14 = queryArchive({ root, host: "a.example", date: "2026-12-14" });
  const expectedBytes = files14.reduce((sum, entry) => sum + statSync(join(root, entry.file)).size, 0);
  assert.equal(day14.bytes, expectedBytes);
  assert.equal(expectedBytes, day14.bytes);
  const daily = JSON.parse(readFileSync(join(root, "2026-12-14", "manifest.json"), "utf8"));
  assert.equal(daily.count, 2);
  assert.equal(daily.bytes, day14.bytes);
  assert.equal(daily.oldestEntry.id, oldest.id);
  assert.equal(daily.entries.length, 2);

  const audit = auditChallengeArchive(root);
  assert.equal(audit.ok, true, audit.problems.join("; "));
  assert.equal(audit.days.length, 2);
  assert.equal(audit.count, 3);
});

test("the body cap is 64 KiB, non-JSON bodies are hashed but never stored, and a non-402 is refused", () => {
  const root = freshRoot();
  const hugeBody = JSON.stringify({ text: "a".repeat(MAX_CHALLENGE_BYTES + 2000) });
  const huge = archiveChallenge({
    root,
    host: "big.example",
    url: "https://big.example/paid",
    path: "/paid",
    status: 402,
    body: hugeBody,
    readAt: "2026-12-15T11:00:00.000Z",
    source: "test-probe",
  });
  assert.equal(huge.entry.bodyTruncated, true);
  assert.equal(huge.entry.bodyBytes, Buffer.byteLength(hugeBody, "utf8"));
  assert.ok(Buffer.byteLength(huge.entry.body, "utf8") <= MAX_CHALLENGE_BYTES);
  assert.equal(huge.entry.bodySha256, sha256Hex(hugeBody));

  const html = "<html><body>not a challenge page</body></html>";
  const page = archiveChallenge({
    root,
    host: "html.example",
    url: "https://html.example/paid",
    path: "/paid",
    status: 402,
    headers: { "content-type": "text/html" },
    body: html,
    readAt: "2026-12-15T11:01:00.000Z",
    source: "test-probe",
  });
  assert.equal(page.entry.body, null, "HTML is never stored");
  assert.equal(page.entry.bodyIsJson, false);
  assert.equal(page.entry.storedBodyBytes, 0);
  assert.equal(page.entry.bodySha256, sha256Hex(html));

  assert.throws(
    () =>
      archiveChallenge({
        root,
        host: "page.example",
        url: "https://page.example/",
        path: "/",
        status: 200,
        body: "<html>200 page</html>",
        readAt: "2026-12-15T11:02:00.000Z",
        source: "test-probe",
      }),
    /402 challenges only|never a page/,
  );
  assert.equal(auditChallengeArchive(root).ok, true);

  /** A multi-byte code point cut at the 64 KiB boundary must not expand to U+FFFD and push the stored copy over the cap. */
  for (const char of ["€", "😀"]) {
    const multilingual = JSON.stringify({ x402Version: 2, note: char.repeat(Math.ceil(MAX_CHALLENGE_BYTES / 3) + 100) });
    const stored = archiveChallenge({
      root,
      host: `multibyte-${char.codePointAt(0).toString(16)}.example`,
      url: `https://multibyte-${char.codePointAt(0).toString(16)}.example/paid`,
      path: "/paid",
      status: 402,
      body: multilingual,
      readAt: "2026-12-15T11:03:00.000Z",
      source: "test-probe",
    });
    assert.equal(stored.entry.bodyTruncated, true);
    const storedBytes = Buffer.byteLength(stored.entry.body, "utf8");
    assert.ok(storedBytes <= MAX_CHALLENGE_BYTES, `${char}: stored ${storedBytes} bytes exceeds the cap`);
    assert.equal(stored.entry.storedBodyBytes, storedBytes);
    assert.equal(stored.entry.bodySha256, sha256Hex(multilingual));
  }
  assert.equal(auditChallengeArchive(root).ok, true, auditChallengeArchive(root).problems.join("; "));
});

test("retention prunes day directories older than 90 days and keeps the boundary day", () => {
  const root = freshRoot();
  const base = { root, host: "old.example", url: "https://old.example/x", path: "/x", status: 402, body: '{"ok":true}', source: "test-probe" };
  archiveChallenge({ ...base, readAt: "2026-09-15T10:00:00.000Z" });
  archiveChallenge({ ...base, readAt: "2026-09-16T10:00:00.000Z" });
  archiveChallenge({ ...base, readAt: "2026-12-15T10:00:00.000Z" });
  const result = pruneArchive({ root, now: new Date("2026-12-15T00:00:00.000Z"), retentionDays: 90 });
  assert.deepEqual(result.removed, ["2026-09-15"]);
  assert.equal(result.cutoff, "2026-09-16");
  const top = JSON.parse(readFileSync(join(root, "manifest.json"), "utf8"));
  assert.deepEqual(top.days.map((day) => day.date), ["2026-09-16", "2026-12-15"]);
  assert.equal(auditChallengeArchive(root).ok, true);
});

test("the audit refuses a tampered manifest, a mismatched SHA or a stored HTML body", () => {
  const root = freshRoot();
  const stored = archiveChallenge({
    root,
    host: "audit.example",
    url: "https://audit.example/paid",
    path: "/paid",
    status: 402,
    headers: { "payment-required": "abc" },
    body: BODY,
    readAt: "2026-12-15T10:00:00.000Z",
    source: "test-probe",
  });

  const manifestPath = join(root, "2026-12-15", "manifest.json");
  const day = JSON.parse(readFileSync(manifestPath, "utf8"));
  day.count = 99;
  day.oldestEntry.id = "wrong";
  writeFileSync(manifestPath, JSON.stringify(day));
  const manifestAudit = auditChallengeArchive(root);
  assert.equal(manifestAudit.ok, false);
  assert.ok(manifestAudit.problems.some((problem) => /manifest count/.test(problem)));
  assert.ok(manifestAudit.problems.some((problem) => /oldestEntry/.test(problem)));

  const entryPath = join(root, stored.file);
  const entry = JSON.parse(readFileSync(entryPath, "utf8"));
  entry.body = JSON.stringify({ x402Version: 2, accepts: [{ amount: "9999" }] });
  writeFileSync(entryPath, JSON.stringify(entry));
  const entryAudit = auditChallengeArchive(root);
  assert.equal(entryAudit.ok, false);
  assert.ok(entryAudit.problems.some((problem) => /bodySha256/.test(problem)));

  const htmlEntry = { ...entry, body: "<html>page</html>", bodyIsJson: false, bodyTruncated: false, storedBodyBytes: 16 };
  writeFileSync(entryPath, JSON.stringify(htmlEntry));
  const htmlAudit = auditChallengeArchive(root);
  assert.ok(htmlAudit.problems.some((problem) => /parse as JSON|not a 402|bodySha256/.test(problem)));
});

test("a probe recording a 402 without storing its challenge is refused", () => {
  const goodPointer = { id: "x", file: "2026-12-15/a/1.json", date: "2026-12-15", sha256: "a".repeat(64) };
  assert.throws(
    () => assertProbeChallengesArchived([{ host: "bare.example", status: 402 }], { label: "payee-sweep" }),
    /payee-sweep: 1 probe\(s\) recorded a 402 without storing the challenge \(bare\.example\)/,
  );
  assert.throws(
    () => assertProbeChallengesArchived([{ host: "bare.example", status: 402, challengeArchive: { id: "x" } }], { label: "probe" }),
    /recorded a 402 without storing the challenge/,
  );
  assert.doesNotThrow(() =>
    assertProbeChallengesArchived(
      [
        { host: "ok.example", status: 402, challengeArchive: goodPointer },
        { host: "missing.example", status: 404 },
      ],
      { label: "probe" },
    ),
  );
});

test("the probe-artefact audit resolves pointers and fails a required 402 without one", () => {
  const root = freshRoot();
  const stored = archiveChallenge({
    root,
    host: "guard.example",
    url: "https://guard.example/paid",
    path: "/paid",
    method: "GET",
    status: 402,
    body: BODY,
    readAt: "2026-12-15T10:00:00.000Z",
    source: "test-probe",
  });
  const pointer = { id: stored.id, file: stored.file, date: stored.date, sha256: stored.sha256, host: stored.host };
  const archivedRow = {
    host: "guard.example",
    url: "https://guard.example/paid",
    path: "/paid",
    method: "GET",
    status: 402,
    readAt: "2026-12-15T10:00:00.000Z",
    challengeArchive: pointer,
  };
  assert.deepEqual(auditProbeArtefact([archivedRow], { label: "probe", root, required: true }), []);

  const bareProblems = auditProbeArtefact(
    [{ host: "bare.example", status: 402, readAt: "2026-12-15T10:00:00.000Z" }],
    { label: "payee-sweep", root, required: true },
  );
  assert.equal(bareProblems.length, 1);
  assert.match(bareProblems[0], /payee-sweep: bare\.example recorded a 402 without storing its challenge/);

  const legacy = auditProbeArtefact([{ host: "old.example", status: 402, readAt: "2026-12-05T10:00:00.000Z" }], {
    label: "legacy",
    root,
    required: false,
    requiredFromDate: "2026-12-15",
  });
  assert.deepEqual(legacy, [], "legacy artefacts written before the archive are not retroactively failed");

  const newBare = auditProbeArtefact([{ host: "new.example", status: 402, readAt: "2026-12-15T10:00:00.000Z" }], {
    label: "legacy",
    root,
    required: false,
    requiredFromDate: "2026-12-15",
  });
  assert.equal(newBare.length, 1, "a 402 probed on or after the archive date is refused even in a legacy-marked artefact");
  assert.match(newBare[0], /new\.example recorded a 402 without storing its challenge/);

  const dangling = auditProbeArtefact(
    [{ ...archivedRow, challengeArchive: { ...pointer, file: "2026-12-15/guard.example/missing.json" } }],
    { label: "probe", root, required: true },
  );
  assert.ok(dangling.some((problem) => /is missing/.test(problem)));
});
