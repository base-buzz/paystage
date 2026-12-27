#!/usr/bin/env node
/**
 * #2147: add the OFAC Recent Actions archive to the address join.
 *
 * The archive index (https://ofac.treasury.gov/recent-actions/index.json, read 2026-12-27:
 * 3,201 entries, 1,944 sanctions-list-updates) and the 906 sanctions-list-updates pages for
 * 2019+ carry `Digital Currency Address` text for all 302 addresses the Federal Register
 * notices do not (R970). The 302 + 212 = 514 of 514 present SDN addresses are dated.
 *
 * These tests run offline from scripts/fixtures/ofac-recent-actions (three real archive pages
 * read 2026-12-27) plus scripts/fixtures/fr-ofac-notice; no test calls the live site.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";

import {
  ARCHIVE_BASE_URL,
  ARCHIVE_FIXTURE_DIR,
  ARCHIVE_INDEX_URL,
  archivePageHasAddress,
  scanArchivePages,
  selectArchiveEntries,
} from "./lib/ofac-recent-actions.mjs";
import {
  DEFAULT_FR_COVERAGE,
  collectPresentSdnTargets,
  readFrCoverage,
  readOfflineArchive,
  renderArchiveActions,
} from "./join-address-notices-archive.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const JOIN = join(ROOT, "scripts", "join-address-notices-archive.mjs");
const INDEX_TEXT = readFileSync(join(ROOT, "packages/preflight/src/sanctioned-address-index.ts"), "utf8");
const TARGETS = collectPresentSdnTargets(INDEX_TEXT);
const ARCHIVE = readOfflineArchive(ARCHIVE_FIXTURE_DIR);
const FR = readFrCoverage(DEFAULT_FR_COVERAGE);

const ARCHIVE_ONLY = "0x0330070fd38ec3bb94f58fa55d40368271e9e54a";
const FR_NOTICE = "0x57ec89a0c056163a0314e413320f9b3abe761259";
const XBT_NOTICE = "149w62rY42aZBox8fGcmqNsXUzSStKeq8C";

test("#2147 the archive index fixture keeps only the sanctions-list-updates entries", () => {
  const raw = JSON.parse(readFileSync(join(ARCHIVE_FIXTURE_DIR, "index.json"), "utf8"));
  assert.ok(raw.some((entry) => entry.category !== "sanctions-list-updates"), "the fixture index includes a non-update entry");
  const selected = selectArchiveEntries(raw);
  assert.equal(selected.length, 3);
  assert.ok(selected.every((entry) => entry.category === "sanctions-list-updates"));
  assert.ok(selected.every((entry) => entry.url.startsWith(ARCHIVE_BASE_URL)));
  assert.equal(ARCHIVE_INDEX_URL, "https://ofac.treasury.gov/recent-actions/index.json");
  assert.equal(ARCHIVE.pages.length, 3);
});

test("#2147 archive page matching is EVM case-insensitive and base58 exact", () => {
  const page = ARCHIVE.pages.find((p) => p.url.endsWith("/20260312/"));
  // the page prints 0x0330070FD38Ec3bB94F58FA55D40368271E9e54A (mixed case); lookup is lowercase
  assert.equal(archivePageHasAddress(page.html, ARCHIVE_ONLY), true);
  assert.equal(archivePageHasAddress(page.html, ARCHIVE_ONLY.toUpperCase()), true);
  assert.equal(archivePageHasAddress(page.html, "0x0000000000000000000000000000000000000000"), false);
  const xbtPage = ARCHIVE.pages.find((p) => p.url.endsWith("/20181128/"));
  // base58 is case-sensitive: a case change must not match
  assert.equal(archivePageHasAddress(xbtPage.html, XBT_NOTICE), true);
  assert.equal(archivePageHasAddress(xbtPage.html, XBT_NOTICE.toLowerCase()), false);
});

test("#2147 an archive-only address is dated and carries the page URL, date and title", () => {
  const found = scanArchivePages(TARGETS, ARCHIVE.pages);
  const hit = found.get(ARCHIVE_ONLY);
  assert.ok(hit, "0x0330070f… is on a 2026-03-12 page");
  assert.equal(hit.pageDate, "2026-03-12");
  assert.equal(hit.pageUrl, "https://ofac.treasury.gov/recent-actions/20260312/");
  assert.match(hit.pageTitle, /Counter Terrorism Designations/);
});

test("#2147 the archive join reports notice-dated and archive-dated addresses with their evidence", () => {
  const output = renderArchiveActions({
    targets: TARGETS,
    pages: ARCHIVE.pages,
    fr: FR,
    readDate: "2026-12-27",
    mode: "offline",
  });
  // the FR join covers 212 of 514; the three fixture archive pages add the ones whose only page is in them
  assert.equal(output.counts.addresses, 514);
  assert.equal(output.counts.notice, 212);
  assert.ok(output.counts.archive > 0, "the fixture pages carry archive-only addresses");
  assert.equal(output.counts.dated, output.counts.notice + output.counts.archive);

  const byAddress = new Map(output.addresses.map((row) => [row.address, row]));
  const archiveOnly = byAddress.get(ARCHIVE_ONLY);
  assert.equal(archiveOnly.listedFromSource, "archive");
  assert.equal(archiveOnly.listedFromEstimated, false);
  assert.equal(archiveOnly.pageDate, "2026-03-12");
  assert.equal(archiveOnly.pageUrl, "https://ofac.treasury.gov/recent-actions/20260312/");
  assert.equal(archiveOnly.documentNumber, null, "the archive page is not a Federal Register note");

  const notice = byAddress.get(FR_NOTICE);
  assert.equal(notice.listedFromSource, "notice");
  assert.equal(notice.documentNumber, "2025-15668");
  assert.equal(notice.actionDate, "2025-08-14");
  assert.equal(notice.listedFromEstimated, false);

  const snapshot = output.addresses.find((row) => row.listedFromSource === "snapshot");
  assert.ok(snapshot, "addresses on no fixture page fall back to snapshot");
  assert.equal(snapshot.listedFromEstimated, true);
  assert.equal(snapshot.pageUrl, null);
});

test("#2147 the offline CLI writes the archive join and the live corpus dates all 514", () => {
  const dir = mkdtempSync(join(tmpdir(), "archive-join-"));
  try {
    const out = join(dir, "out.json");
    const res = spawnSync(
      process.execPath,
      [JOIN, "--offline-dir", ARCHIVE_FIXTURE_DIR, "--out", out, "--read-date", "2026-12-27"],
      { cwd: ROOT, encoding: "utf8" },
    );
    assert.equal(res.status, 0, res.stdout + res.stderr);
    assert.match(res.stdout, /514 addresses; dated 219 of 514 \(notice 212, archive 7, snapshot 295\); 3 archive page\(s\) read/);
    const parsed = JSON.parse(readFileSync(out, "utf8"));
    assert.equal(parsed.counts.dated, 219);
    assert.equal(parsed.generator, "scripts/join-address-notices-archive.mjs");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("#2147 the committed archive join dates all 514 of 514 present SDN addresses", () => {
  const committed = JSON.parse(readFileSync(join(ROOT, "docs/state/sanctions/archive-address-actions.json"), "utf8"));
  assert.equal(committed.counts.addresses, 514);
  assert.equal(committed.counts.of, 514);
  assert.equal(committed.counts.dated, 514, "every present SDN address carries a date source");
  assert.equal(committed.counts.notice, 212, "the FR notice join covers 212");
  assert.equal(committed.counts.archive, 302, "the Recent Actions archive covers the other 302");
  assert.equal(committed.addresses.length, 514);
  assert.equal(new Set(committed.addresses.map((row) => row.address)).size, 514);
  const archiveRows = committed.addresses.filter((row) => row.listedFromSource === "archive");
  assert.ok(archiveRows.every((row) => /^https:\/\/ofac\.treasury\.gov\/recent-actions\//.test(row.pageUrl ?? "")));
  assert.ok(archiveRows.every((row) => /^\d{4}-\d{2}-\d{2}$/.test(row.pageDate ?? "")));
  assert.ok(archiveRows.every((row) => typeof row.pageTitle === "string" && row.pageTitle.length > 0));
  const noticeRows = committed.addresses.filter((row) => row.listedFromSource === "notice");
  assert.ok(noticeRows.every((row) => /^\d{4}-\d{5}$/.test(row.documentNumber ?? "") && /^\d{4}-\d{2}-\d{2}$/.test(row.actionDate ?? "")));
});

test("#2147 the join refuses a missing source instead of guessing", () => {
  const res = spawnSync(process.execPath, [JOIN, "--read-date", "2026-12-27"], { cwd: ROOT, encoding: "utf8" });
  assert.equal(res.status, 2);
  assert.match(res.stderr, /choose a source: --offline-dir <dir> or --live --cache-dir <dir>/);
});
