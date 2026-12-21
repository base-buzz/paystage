#!/usr/bin/env node
/**
 * The host half of the ATTENTION → response loop (#1848).
 *
 * The console raises one `public.admin_attention` event per classified reason with the action it chose
 * (`row` | `job` | `cos`). This script drains the pending events on the host, where the loop's row
 * writer and Postgres live:
 *
 *   row → `backlog-file.mjs --title … --source … --done-when …`; the row id + state are written back
 *   job → `scripts/live-pages-refresh.mjs`; a failed refresh becomes a row carrying the error
 *   cos → printed as `COS MESSAGE: …` for the CoS session running the tick (status queued)
 *
 * Dedupe: a `row` event whose `dedupe_key` already has a filed row is marked `deduped` and linked to
 * that row — a quiet surface gets one row, not one per page view.
 *
 * Env: SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY (or SUPABASE_SERVICE_KEY), OPS_BIN (default /work/ops/bin),
 * SUPABASE_DB_URL for the refresh. Exit 0 when every pending event was decided (filed/deduped/job/queued);
 * 1 when an action failed and its error was recorded.
 */
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const OPS_BIN = process.env.OPS_BIN || "/work/ops/bin";
const TABLE = "admin_attention";

function env(name) {
  return String(process.env[name] ?? "");
}

function headers() {
  const key = env("SUPABASE_SERVICE_ROLE_KEY") || env("SUPABASE_SERVICE_KEY");
  return { apikey: key, Authorization: `Bearer ${key}`, "Content-Type": "application/json", Prefer: "return=representation" };
}

function supabaseUrl(path) {
  return `${env("SUPABASE_URL").replace(/\/+$/, "")}/rest/v1/${path}`;
}

async function select(path) {
  const res = await fetch(supabaseUrl(path), { headers: headers(), cache: "no-store" });
  if (!res.ok) throw new Error(`GET ${path} answered HTTP ${res.status}`);
  return res.json();
}

async function patch(id, body) {
  const res = await fetch(supabaseUrl(`${TABLE}?id=eq.${id}`), {
    method: "PATCH",
    headers: headers(),
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`PATCH admin_attention#${id} answered HTTP ${res.status}`);
  return res.json();
}

function fileRow({ title, source, doneWhen, property }) {
  const args = [
    `${OPS_BIN}/backlog-file.mjs`,
    "--title",
    title,
    "--source",
    source || "#1848 admin ATTENTION → response",
    "--done-when",
    doneWhen,
    "--gate",
    "none",
    "--priority",
    "top",
    ...(property ? ["--property", property] : []),
  ];
  try {
    const out = execFileSync("node", args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
    const match = /filed #(\d+)/.exec(out);
    if (!match) return { ok: false, error: `backlog-file did not print a row id: ${out.trim().slice(0, 200)}` };
    return { ok: true, id: Number(match[1]), state: "open" };
  } catch (error) {
    const detail = `${error?.stdout ?? ""}${error?.stderr ?? ""}${error?.message ?? ""}`.trim();
    return { ok: false, error: detail.slice(0, 300) };
  }
}

function runRefresh() {
  try {
    const out = execFileSync("node", [`${ROOT}scripts/live-pages-refresh.mjs`], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    });
    return { ok: true, output: out.trim() };
  } catch (error) {
    const detail = `${error?.stdout ?? ""}${error?.stderr ?? ""}${error?.message ?? ""}`.trim();
    return { ok: false, error: detail.slice(0, 300) };
  }
}

async function dedupedRow(event) {
  const key = encodeURIComponent(event.dedupe_key);
  const rows = await select(
    `${TABLE}?select=id,row_id,row_state&dedupe_key=eq.${key}&row_id=not.is.null&id=neq.${event.id}&order=recorded_at.desc&limit=1`,
  );
  return rows[0] ?? null;
}

async function drain() {
  if (!env("SUPABASE_URL") || !(env("SUPABASE_SERVICE_ROLE_KEY") || env("SUPABASE_SERVICE_KEY"))) {
    console.error("attention-response: SUPABASE_URL and a service key are required");
    return 2;
  }

  const pending = await select(`${TABLE}?status=eq.pending&order=recorded_at.asc&limit=50`);
  let failures = 0;

  for (const event of pending) {
    try {
      if (event.action === "row") {
        const existing = await dedupedRow(event);
        if (existing) {
          await patch(event.id, {
            status: "deduped",
            row_id: existing.row_id,
            row_state: existing.row_state,
          });
          console.log(`row already exists for ${event.dedupe_key}: #${existing.row_id} (${existing.row_state})`);
          continue;
        }
        const filed = fileRow({
          title: event.title || event.summary,
          source: event.source,
          doneWhen: event.done_when,
          property: event.property,
        });
        if (filed.ok) {
          await patch(event.id, { status: "filed", row_id: filed.id, row_state: filed.state });
          console.log(`filed #${filed.id} for ${event.dedupe_key}`);
        } else {
          failures += 1;
          await patch(event.id, { status: "failed", error: filed.error });
          console.error(`row action failed for ${event.dedupe_key}: ${filed.error}`);
        }
      } else if (event.action === "job") {
        const ran = runRefresh();
        if (ran.ok) {
          await patch(event.id, { status: "done", job_ok: true, error: null });
          console.log(`ran ${event.job || "live_pages_refresh"}: ${ran.output}`);
        } else {
          // A failed refresh is a row carrying the error — still exactly one action for the reason.
          const filed = fileRow({
            title: `live_pages refresh failed: ${ran.error}`,
            source: event.source || "#1848 admin ATTENTION → response",
            doneWhen: "the refresh job runs and live_pages.computed_at is under 26h old",
            property: event.property || "paystage.xyz",
          });
          if (filed.ok) {
            await patch(event.id, {
              status: "filed",
              action: "row",
              job_ok: false,
              row_id: filed.id,
              row_state: filed.state,
              error: ran.error,
            });
            console.log(`refresh failed; filed #${filed.id} with the error`);
          } else {
            failures += 1;
            await patch(event.id, { status: "failed", job_ok: false, error: `${ran.error}; row: ${filed.error}` });
            console.error(`refresh and its fallback row both failed for ${event.dedupe_key}`);
          }
        }
      } else if (event.action === "cos") {
        console.log(`COS MESSAGE: ${event.message || event.summary}`);
        await patch(event.id, { status: "queued" });
      } else {
        failures += 1;
        await patch(event.id, { status: "failed", error: `unknown action: ${event.action}` });
      }
    } catch (error) {
      failures += 1;
      console.error(`attention-response: ${event.dedupe_key} failed: ${error?.message ?? error}`);
    }
  }

  console.log(`attention-response: ${pending.length - failures}/${pending.length} decided`);
  return failures > 0 ? 1 : 0;
}

process.exit(await drain());
