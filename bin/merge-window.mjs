#!/usr/bin/env node
/**
 * The merge window: one gate at a time on `main`, and it is a file rather than a promise (#merge-window).
 *
 * The failure it exists for, measured three times on 2026-12-03: a session starts a six-minute `ci-local` gate, another session lands a commit while it
 * runs, the gate goes red on the rebase it did not do, and the push carries main's old head so the *push* succeeds and the *fix* does not. A norm did not
 * survive one evening; a marker plus a hook does, because `pre-push` cannot be talked out of it.
 *
 *   node bin/merge-window.mjs --acquire [minutes]   # exit 0 taken · 10 someone else holds it
 *   node bin/merge-window.mjs --release             # exit 0 released · 10 not the holder
 *   node bin/merge-window.mjs --status              # exit 0 free · 10 held
 *
 * An expired window is **stolen, not respected**: a crashed gate must not block main forever, and the 15-minute default is short enough that a real
 * gate (6–8 minutes) fits inside it with room for a rebase.
 */
import { existsSync, mkdirSync, readFileSync, statSync, unlinkSync, writeFileSync } from "node:fs";

/**
 * **The marker lives in the ops tree, not the repo** — `main` is one thing shared by every session, and the ops volume is the only path all of them see.
 * A first version wrote it under the repo's `docs/state`, which meant two sessions could each hold a "window" and neither would see the other's.
 * `MERGE_WINDOW_FILE` exists for tests; production uses the shared path.
 */
/**
 * The live ops tree, not the retired `/work/ops` path. The 2026-12-17 repoint moved the tree to
 * `/work/.wt/ops-run`; this file kept the old path, so every main push's `--status` created an
 * empty `/work/ops/docs/state` that then made `gen-payer-alert --check` redden the gate.
 */
const OPS_ROOT = process.env.OPS_ROOT || "/work/.wt/ops-run";
const FILE = process.env.MERGE_WINDOW_FILE || `${OPS_ROOT}/docs/state/merge-window`;
const STATE = FILE.slice(0, FILE.lastIndexOf("/")) || `${OPS_ROOT}/docs/state`;
const DEFAULT_MINUTES = 15;

const args = process.argv.slice(2);
/**
 * **The state directory is created only by the command that writes the marker** (2026-12-29).
 * `--status` runs from the pre-push hook on every push and from `merge-batch`; creating the
 * directory there made an empty `/work/ops/docs/state` on a host whose ops tree is not at
 * `/work/ops`, which then made `gen-payer-alert --check` compare `committed none` with
 * `ops unknown` and reddened the gate. A read must not create the tree it reads.
 */
const WRITES = args.includes("--acquire") || args.includes("--release") || args.includes("--force");
if (WRITES) mkdirSync(STATE, { recursive: true });

/** Who this process is: the session id when the harness provides one, then the pid — never a person's name. */
/** The checkout a session is gating from — the second half of "who", because a session id does not tell you which tree to avoid. */
function worktree() {
  try {
    return process.cwd();
  } catch {
    return "(unknown checkout)";
  }
}

function holder() {
  const raw = (process.env.DSH_SESSION_ID || process.env.DSH_SESSION || "").replace(/^session-/, "");
  return raw ? `session-${raw.slice(0, 8)}` : `pid-${process.pid}`;
}

function read() {
  if (!existsSync(FILE)) return null;
  try {
    return JSON.parse(readFileSync(FILE, "utf8"));
  } catch {
    return { holder: "unreadable", expiresAt: new Date(0).toISOString(), note: "the marker is not JSON" };
  }
}

function alive(window) {
  return window && Date.parse(window.expiresAt) > Date.now();
}

if (args.includes("--status")) {
  const window = read();
  if (!alive(window)) {
    console.log("merge-window: free" + (window ? ` (an expired window by ${window.holder} is clearable)` : ""));
    process.exit(0);
  }
  console.log(`merge-window: held by ${window.holder ?? window.owner ?? window.session ?? window.by ?? "an unnamed session"}${window.worktree ? ` from ${window.worktree}` : ""} until ${window.expiresAt}`);
  process.exit(10);
}

if (args.includes("--release")) {
  const window = read();
  if (!window) {
    console.log("merge-window: free (nothing to release)");
    process.exit(0);
  }
  /**
   * **No `--force` release, on purpose.** I added one for a minute and used it by accident, clearing a window another session had just taken — which is
   * precisely the accident the window exists to prevent, committed by the tool built to prevent it. A crashed gate does not need a force flag: the marker
   * expires, `check-merge-window` names a stale one on the board, and `pre-push` treats expired as free.
   */
  const me = holder();
  /**
   * Accept **both spellings** of the holder (`holder` and `owner`) — the marker this tool writes carries both, and a marker written before
   * that fix (or by the Master) carries `owner` alone. On 2026-12-03 a window sat stale for 37 minutes because its own opener could not
   * release it: the reader accepted `owner`, the releaser compared `holder` and saw `undefined`. A lock its opener cannot release is the
   * same defect as a guard that refuses honest writes.
   */
  const foundingHolder = window.holder ?? window.owner ?? window.session ?? window.by;
  /**
   * **Compare identities the way they are written, not as strings.** `holder()` shortens a session id to `session-XXXXXXXX`, and a marker written by hand
   * carries the full id — so the same session was refused release of its own window. Normalising both sides to the short form is the same fix as accepting
   * both spellings, one layer down: a lock its opener cannot release is a guard that refuses honest work.
   */
  const same = (a, b) => {
    const norm = (v) => String(v ?? "").replace(/^session-/, "").slice(0, 8);
    return norm(a) !== "" && norm(a) === norm(b);
  };
  if (!same(foundingHolder, me)) {
    console.log(`merge-window: held by ${foundingHolder ?? "an unknown session"}; only its holder may release it (it expires on its own)`);
    process.exit(10);
  }
  unlinkSync(FILE);
  console.log("merge-window: released");
  process.exit(0);
}

if (args.includes("--acquire")) {
  const index = args.indexOf("--acquire");
  const minutes = Number(args[index + 1]) || DEFAULT_MINUTES;
  const window = read();
  const me = holder();
  if (alive(window) && (window.holder ?? window.owner ?? window.session ?? window.by) !== me) {
    console.log(`merge-window: held by ${window.holder} until ${window.expiresAt} — gate after it clears, or steal it with --force`);
    process.exit(10);
  }
  const stamp = new Date(Date.now() + minutes * 60_000).toISOString();
  /** `owner` as well as `holder`: the Master's marker uses `owner`, and two spellings of one fact is how a marker gets misread. */
  writeFileSync(FILE, `${JSON.stringify({ holder: me, owner: me, worktree: worktree(), acquiredAt: new Date().toISOString(), expiresAt: stamp, minutes }, null, 2)}\n`);
  console.log(`merge-window: acquired for ${minutes} min by ${me} from ${worktree()} until ${stamp}`);
  process.exit(0);
}

/** No flag: a plain read is the useful default — it is what a hook and a human both want. */
const window = read();
if (alive(window)) {
  console.log(`merge-window: held by ${window.holder} until ${window.expiresAt}`);
  process.exit(10);
}
console.log("merge-window: free");
process.exit(0);
