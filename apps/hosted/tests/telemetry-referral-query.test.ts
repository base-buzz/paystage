import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

/**
 * #991 — the cross-property query is committed SQL, so it is asserted twice.
 *
 * The text assertions are the part that runs everywhere: the file must filter exactly the two declared labels and
 * group by the UTC week of the event timestamp, because a query that drifts to `referrer is not null` would answer a
 * different question and look green.
 *
 * The execution half runs the real file against a throwaway PostgreSQL cluster and a fixture table, when the Postgres
 * binaries are present. That is the only way to prove the SQL parses and the week arithmetic is right; when the
 * binaries are absent the execution test **skips with its reason** rather than pretending a text match is a run.
 * Nothing here touches a live project or the production `events` table.
 */

const QUERY_PATH = join(import.meta.dirname, "../sql/events_cross_property_weekly.sql");
const QUERY = readFileSync(QUERY_PATH, "utf8");
const QUERY_CODE = QUERY.replace(/--[^\n]*/g, "").toLowerCase();

/** `initdb`/`pg_ctl`/`psql` live beside each other; check the env override, then the conventional installs. */
function postgresBinDir(): string | null {
  const explicit = process.env.PG_BIN;
  if (explicit && existsSync(join(explicit, "initdb"))) return explicit;

  for (const root of ["/usr/lib/postgresql", "/usr/local/pgsql", "/opt/homebrew/opt/postgresql"]) {
    if (!existsSync(root)) continue;
    let versions: string[] = [];
    try {
      versions = readdirSync(root).sort().reverse();
    } catch {
      continue;
    }
    for (const version of versions) {
      const bin = join(root, version, "bin");
      if (existsSync(join(bin, "initdb")) && existsSync(join(bin, "pg_ctl")) && existsSync(join(bin, "psql"))) {
        return bin;
      }
    }
  }
  return null;
}

const PG_BIN = postgresBinDir();

describe("the cross-property weekly query", () => {
  it("filters exactly paystage -> 402board and groups by the UTC week of the event", () => {
    expect(QUERY_CODE).toMatch(/from\s+public\.events/);
    expect(QUERY_CODE).toMatch(/where\s+referrer\s*=\s*'paystage\.xyz'/);
    expect(QUERY_CODE).toMatch(/and\s+destination\s*=\s*'402board\.com'/);
    expect(QUERY_CODE).toMatch(/date_trunc\('week',\s*ts at time zone 'utc'\)/);
    expect(QUERY_CODE).toMatch(/group by 1/);
    // The negative that matters: no window may become "any declared referral".
    expect(QUERY_CODE).not.toMatch(/referrer\s+is\s+not\s+null/);
    expect(QUERY_CODE).not.toMatch(/destination\s+is\s+not\s+null/);
  });
});

const SKIP_REASON = PG_BIN === null ? "Postgres binaries (initdb/pg_ctl/psql) are not installed here" : false;

describe.skipIf(SKIP_REASON)("the cross-property weekly query against a fixture schema", () => {
  let cluster = "";
  let port = 0;

  beforeAll(() => {
    const started = startCluster(PG_BIN!);
    cluster = started.dir;
    port = started.port;
    psql([
      "-c",
      "create table public.events (ts timestamptz not null default now(), referrer text, destination text);",
    ]);
    // Three hits: two in the week of 2026-12-07, one in the week of 2026-11-30.
    // Four misses: the right referrer with no destination, the reverse direction, a different property, and a null pair.
    psql([
      "-c",
      `insert into public.events (ts, referrer, destination) values
         ('2026-12-07T00:00:00Z', 'paystage.xyz', '402board.com'),
         ('2026-12-09T23:59:59Z', 'paystage.xyz', '402board.com'),
         ('2026-12-01T12:00:00Z', 'paystage.xyz', '402board.com'),
         ('2026-12-08T12:00:00Z', 'paystage.xyz', null),
         ('2026-12-08T12:00:00Z', '402board.com', 'paystage.xyz'),
         ('2026-12-08T12:00:00Z', 'vouchguard.app', '402board.com'),
         ('2026-12-08T12:00:00Z', null, null);`,
    ]);
  });

  afterAll(() => {
    if (cluster !== "") stopCluster(cluster);
  });

  function psql(extra: string[]): string {
    return execFileSync(
      join(PG_BIN!, "psql"),
      ["-h", cluster, "-p", String(port), "-d", "postgres", "-v", "ON_ERROR_STOP=1", "-A", "-t", ...extra],
      { encoding: "utf8", timeout: 30_000 },
    );
  }

  it("runs, and folds events into the UTC week beginning Monday", () => {
    const out = psql(["-f", QUERY_PATH]).trim().split("\n").filter(Boolean);
    expect(out).toEqual(["2026-12-07|2", "2026-11-30|1"]);
  });

  /** The fixture is not the production table: prove the file rejects a pair between two other properties. */
  it("does not count a referral between two other properties", () => {
    psql([
      "-c",
      `insert into public.events (ts, referrer, destination)
         values ('2026-12-10T00:00:00Z', 'vouchguard.app', 'the402pump.fun');`,
    ]);
    const out = psql(["-f", QUERY_PATH]).trim();
    expect(out).toContain("2026-12-07|2");
    expect(out).not.toContain("vouchguard");
  });
});

function startCluster(bin: string): { dir: string; port: number } {
  const dir = mkdtempSync(join(tmpdir(), "paystage-pg991-"));
  // A pid-derived port keeps parallel test files apart; the socket directory is the cluster itself, so no /tmp race.
  const port = 56000 + (process.pid % 500) * 2;
  execFileSync(join(bin, "initdb"), ["-D", dir, "-A", "trust", "--no-locale"], { stdio: "pipe", timeout: 30_000 });
  execFileSync(
    join(bin, "pg_ctl"),
    ["-D", dir, "-w", "-o", `-p ${port} -k ${dir}`, "-l", join(dir, "server.log"), "start"],
    { stdio: "pipe", timeout: 30_000 },
  );
  return { dir, port };
}

function stopCluster(dir: string): void {
  try {
    execFileSync(join(PG_BIN!, "pg_ctl"), ["-D", dir, "-m", "immediate", "stop"], {
      stdio: "pipe",
      timeout: 15_000,
    });
  } catch {
    // A cluster that is already gone is not a test failure.
  }
  rmSync(dir, { recursive: true, force: true });
}
