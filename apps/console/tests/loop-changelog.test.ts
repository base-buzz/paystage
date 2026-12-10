import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";

import changelog from "@/lib/loop-changelog.generated.json";
import { GET, LOOP_CHANGELOG_CACHE_CONTROL } from "@/app/api/loop/changelog/route";

/**
 * #980: the changelog is derived, one entry per closed row with a sha.
 *
 * These assertions are the guard, not a description of the file. A closed row with a sha that is
 * missing from the artefact is a closure the changelog lost; an entry with no sha or timestamp is a
 * line nobody can verify; a count that disagrees with its entries is a number that will be quoted
 * wrongly. The snapshot is outside the repo, so a runner without /work/ops skips the comparison with
 * a printed reason rather than pretending it passed — the structural checks still run everywhere.
 */

const SNAPSHOT_PATH = process.env.LOOP_SNAPSHOT_PATH ?? "/work/ops/docs/state/loop-snapshot.json";
const MIRROR_PATH = process.env.LOOP_MIRROR_PATH ?? "/work/ops/docs/backlog.md";
const GENERATOR = fileURLToPath(new URL("../../../scripts/gen-loop-changelog.mjs", import.meta.url));

type Entry = { id: number; title: string | null; closedAt: string; sha: string; titleNote?: string };
type SnapshotRow = { state?: string; sha?: string | null; closed_at?: string | null };

const temporaryDirectories: string[] = [];
function tempDir(): string {
  const directory = mkdtempSync(join(tmpdir(), "loop-changelog-"));
  temporaryDirectories.push(directory);
  return directory;
}
afterEach(() => {
  while (temporaryDirectories.length > 0) rmSync(temporaryDirectories.pop()!, { recursive: true, force: true });
});

function readSnapshot(): { at: string; rows: Record<string, SnapshotRow> } | null {
  if (!existsSync(SNAPSHOT_PATH)) return null;
  return JSON.parse(readFileSync(SNAPSHOT_PATH, "utf8"));
}

function closedWithSha(snapshot: { rows: Record<string, SnapshotRow> }) {
  return Object.entries(snapshot.rows)
    .filter(([, row]) => row.state === "closed" && typeof row.sha === "string" && row.sha.length > 0 && row.closed_at)
    .map(([id, row]) => ({ id: Number(id), sha: row.sha as string, closedAt: row.closed_at as string }));
}

function mirrorTitle(id: number): string | null {
  if (!existsSync(MIRROR_PATH)) return null;
  for (const line of readFileSync(MIRROR_PATH, "utf8").split("\n")) {
    const match = /^(\d+)\.\s+(.*)$/.exec(line);
    if (!match || Number(match[1]) !== id) continue;
    const title = match[2].replace(/~~/g, "").replace(/\s+/g, " ").trim();
    return title.length > 0 ? title : null;
  }
  return null;
}

describe("loop changelog artefact", () => {
  const entries = changelog.entries as Entry[];

  it("states its schema and that it came from the store snapshot", () => {
    expect(changelog.schema).toBe("paystage-loop-changelog/v1");
    expect(changelog.generatedFrom.snapshot.path).toBe("loop-snapshot.json");
    expect(Number.isNaN(Date.parse(changelog.generatedFrom.snapshot.at))).toBe(false);
  });

  it("has one entry per closed row with a sha, and no more", () => {
    const snapshot = readSnapshot();
    if (!snapshot) {
      console.warn(`loop changelog: skipped the snapshot comparison — ${SNAPSHOT_PATH} is absent on this runner`);
      return;
    }
    const expected = closedWithSha(snapshot);
    const actual = new Map(entries.map((entry) => [entry.id, entry]));
    for (const row of expected) {
      const entry = actual.get(row.id);
      expect(entry, `closed row ${row.id} with sha ${row.sha} is missing from the changelog`).toBeDefined();
      expect(entry!.sha, `row ${row.id} sha matches the snapshot`).toBe(row.sha);
      expect(entry!.closedAt, `row ${row.id} closure timestamp matches the snapshot`).toBe(row.closedAt);
    }
    expect(entries.length, "count agrees with the snapshot's closed-with-sha rows").toBe(expected.length);
    expect(changelog.count).toBe(expected.length);
    expect(changelog.generatedFrom.snapshot.at).toBe(snapshot.at);
  });

  it("carries a sha and a readable timestamp on every entry", () => {
    for (const entry of entries) {
      expect(Number.isInteger(entry.id) && entry.id > 0, `entry ${entry.id} has an integer id`).toBe(true);
      expect(typeof entry.sha === "string" && entry.sha.length > 0, `entry ${entry.id} has a sha`).toBe(true);
      expect(Number.isNaN(Date.parse(entry.closedAt)), `entry ${entry.id} has a readable closedAt`).toBe(false);
    }
  });

  it("is in strictly ascending id order with a count that agrees with its entries", () => {
    expect(changelog.count).toBe(entries.length);
    const ids = entries.map((entry) => entry.id);
    expect(ids).toEqual([...ids].sort((a, b) => a - b));
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("takes every title from the mirror, and never invents one", () => {
    if (!existsSync(MIRROR_PATH)) {
      console.warn(`loop changelog: skipped the title comparison — ${MIRROR_PATH} is absent on this runner`);
      return;
    }
    for (const entry of entries) {
      expect(entry.title, `row ${entry.id} title matches the mirror`).toBe(mirrorTitle(entry.id));
      if (entry.title !== null) expect(entry.titleNote).toBeUndefined();
    }
  });
});

describe("the route serves the artefact at a stable path", () => {
  it("answers 200 with JSON, a short cache and the committed bytes", async () => {
    const response = await GET();
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toContain("application/json");
    const cacheControl = response.headers.get("cache-control") ?? "";
    expect(cacheControl).toBe(LOOP_CHANGELOG_CACHE_CONTROL);
    const maxAge = Number(/max-age=(\d+)/.exec(cacheControl)?.[1]);
    expect(Number.isFinite(maxAge)).toBe(true);
    expect(maxAge).toBeGreaterThan(0);
    expect(maxAge, "the changelog changes whenever a row closes, so its cache floor is short").toBeLessThanOrEqual(300);
    const body = await response.json();
    expect(body).toEqual(changelog);
  });
});

describe("the generator's CI behaviour", () => {
  it("skips --check with a clear message when the store snapshot is absent", () => {
    const directory = tempDir();
    const absent = join(directory, "loop-snapshot.json");
    const output = execFileSync(process.execPath, [GENERATOR, "--check"], {
      encoding: "utf8",
      env: { ...process.env, LOOP_SNAPSHOT_PATH: absent, LOOP_MIRROR_PATH: join(directory, "backlog.md") },
    });
    expect(output).toContain("skipped");
    expect(output).toContain(absent);
    expect(output).toContain("CI does not mount /work/ops");
  });

  it("fails --check when the committed artefact is stale", () => {
    const snapshot = readSnapshot();
    if (!snapshot) {
      console.warn(`loop changelog: skipped the stale-artefact case — ${SNAPSHOT_PATH} is absent on this runner`);
      return;
    }
    const directory = tempDir();
    const stale = join(directory, "loop-changelog.generated.json");
    writeFileSync(stale, "{}\n");
    let status: number | undefined;
    try {
      execFileSync(process.execPath, [GENERATOR, "--check"], {
        encoding: "utf8",
        stdio: "pipe",
        env: { ...process.env, LOOP_CHANGELOG_OUT: stale },
      });
    } catch (error) {
      status = (error as { status?: number }).status;
    }
    expect(status, "a stale artefact must fail the check rather than pass it").toBe(1);
  });

  it("renders a missing title as null with a note, not a fabricated name", () => {
    const directory = tempDir();
    const snapshot = join(directory, "loop-snapshot.json");
    const output = join(directory, "out.json");
    writeFileSync(
      snapshot,
      JSON.stringify({
        at: "2026-12-10T00:00:00.000Z",
        rows: { "999": { state: "closed", sha: "f".repeat(40), closed_at: "2026-12-10T00:00:00.000Z" } },
      }),
    );
    writeFileSync(join(directory, "backlog.md"), "# Backlog\n\n1. ~~some other row~~\n");
    execFileSync(process.execPath, [GENERATOR], {
      encoding: "utf8",
      env: {
        ...process.env,
        LOOP_SNAPSHOT_PATH: snapshot,
        LOOP_MIRROR_PATH: join(directory, "backlog.md"),
        LOOP_CHANGELOG_OUT: output,
      },
    });
    const written = JSON.parse(readFileSync(output, "utf8"));
    expect(written.count).toBe(1);
    expect(written.entries[0].id).toBe(999);
    expect(written.entries[0].title).toBeNull();
    expect(written.entries[0].titleNote).toContain("no title found");
  });
});
