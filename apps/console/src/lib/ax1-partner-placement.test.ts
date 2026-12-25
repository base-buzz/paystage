/**
 * #1577 — the AX1 partner placement guard fails closed.
 *
 * A check that only ever passes is a check nobody has seen work. This test copies the committed record into a
 * temp directory, breaks it the way each rule is meant to catch, and asserts the check exits 1 with the reason.
 * It also re-derives the committed record's links and statuses, so the passing line is a fact about the bytes.
 */
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

const CONSOLE_ROOT = resolve(process.cwd());
const ROOT = resolve(CONSOLE_ROOT, "../..");
const CHECK = join(ROOT, "scripts/check-ax1-partner-placement.mjs");
const RECORD = join(CONSOLE_ROOT, "src/lib/ax1-partner-placement.generated.json");

const dirs: string[] = [];
afterEach(() => {
  while (dirs.length > 0) rmSync(dirs.pop()!, { recursive: true, force: true });
});

function runAgainst(mutate: (record: any) => void): { code: number; stderr: string; stdout: string } {
  const dir = mkdtempSync(join(tmpdir(), "ax1-partner-placement-"));
  dirs.push(dir);
  const record = JSON.parse(readFileSync(RECORD, "utf8"));
  mutate(record);
  const path = join(dir, "ax1-partner-placement.generated.json");
  writeFileSync(path, JSON.stringify(record));
  try {
    const stdout = execFileSync(process.execPath, [CHECK, "--record", path], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
    return { code: 0, stderr: "", stdout };
  } catch (error: any) {
    return { code: error.status ?? 1, stderr: String(error.stderr ?? ""), stdout: String(error.stdout ?? "") };
  }
}

const committed = JSON.parse(readFileSync(RECORD, "utf8"));
const partner = (record: any, name: string) => record.partners.find((entry: any) => entry.name === name);

describe("#1577 the AX1 partner placement record", () => {
  it("places sport.fun and Upshot at their Base App links, with Upshot's AX1 campaign and no x402-Bazaar listing", () => {
    expect(partner(committed, "sport.fun").placement.baseAppUrls).toEqual(["https://base.app/app/sport.fun"]);
    expect(partner(committed, "Upshot").placement.baseAppUrls).toEqual([
      "https://base.app/app/upshot.cards",
      "https://base.app/app/upshot.xyz",
    ]);
    expect(partner(committed, "Upshot").placement.campaignUrl).toBe("https://upshot.cards/sponsor/AX1");
    expect(partner(committed, "sport.fun").placement.x402BazaarListed).toBe(false);
    expect(partner(committed, "Upshot").placement.x402BazaarListed).toBe(false);
    expect(committed.bazaar.partnerMatches).toBe(0);
  });

  it("passes on the committed record", () => {
    const run = runAgainst(() => {});
    expect(run.code).toBe(0);
    expect(run.stdout).toContain("ax1-partner-placement: ok");
  });

  it("fails when a partner is labelled an x402 seller without a host/payee", () => {
    const run = runAgainst((record) => {
      partner(record, "Upshot").x402Seller = true;
    });
    expect(run.code).toBe(1);
    expect(run.stderr).toContain("Upshot is labelled x402 seller without a host/payee");
  });

  it("fails when a partner asserts an x402-Bazaar listing", () => {
    const run = runAgainst((record) => {
      partner(record, "sport.fun").placement.x402BazaarListed = true;
    });
    expect(run.code).toBe(1);
    expect(run.stderr).toContain("asserts an x402-Bazaar listing");
  });

  it("fails when a Base App link is replaced", () => {
    const run = runAgainst((record) => {
      partner(record, "sport.fun").placement.baseAppUrls = ["https://base.app/app/somewhere-else"];
    });
    expect(run.code).toBe(1);
    expect(run.stderr).toContain("sport.fun Base App URLs");
  });

  it("fails when the campaign URL is dropped", () => {
    const run = runAgainst((record) => {
      partner(record, "Upshot").placement.campaignUrl = null;
    });
    expect(run.code).toBe(1);
    expect(run.stderr).toContain("Upshot campaign URL");
  });

  it("fails when a quoted source changed", () => {
    const run = runAgainst((record) => {
      record.source[0].sha256 = "0".repeat(64);
    });
    expect(run.code).toBe(1);
    expect(run.stderr).toContain("quoted source changed");
  });

  it("fails a surface that calls a partner an x402 seller", () => {
    const dir = mkdtempSync(join(tmpdir(), "ax1-partner-surface-"));
    dirs.push(dir);
    const surface = join(dir, "surface.txt");
    writeFileSync(surface, "Upshot is an x402 seller with a Bazaar listing and no x402 host/payee");
    try {
      execFileSync(process.execPath, [CHECK, "--surface", surface], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
      throw new Error("the check passed a surface that calls a partner an x402 seller");
    } catch (error: any) {
      expect(error.status).toBe(1);
      expect(String(error.stderr)).toContain("labels a partner an x402 seller");
    }
  });
});
