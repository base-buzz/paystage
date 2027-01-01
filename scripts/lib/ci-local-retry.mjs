/**
 * The console build's one bounded retry (#2367).
 *
 * In a fresh gate worktree the first `console-build` (`npm run build` in `apps/console`) can fail with
 *
 *   ENOENT: no such file or directory, open '<worktree>/apps/console/.next/server/pages-manifest.json'
 *
 * while the second build in the same worktree succeeds. The failure is transient, but it is still a
 * failure: only the check named `console-build` gets one retry, and a second failure fails the gate.
 * No other check is retried, and the retry does not bypass the dedupe set — it is an explicit second
 * attempt for this one check, not a re-plan that could skip it as already covered.
 */
export const CONSOLE_BUILD_ID = "console-build";

/** The check may pass even on a non-zero exit, per the manifest's allow flags. */
export function defaultAllowed(check, result) {
  return result.status === 0 || Boolean(check.allowFailure) || (Boolean(check.allowExit2) && result.status === 2);
}

/** A short, human-readable reason for the retry log; the measured failure gets its own label. */
export function consoleBuildFailureReason(result) {
  const output = String(result?.output ?? "");
  if (/ENOENT: no such file or directory, open ['"]?[^'"\n]*pages-manifest\.json/.test(output)) {
    return "ENOENT pages-manifest.json";
  }
  const lines = output
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
  const last = lines.at(-1) ?? "";
  const status = result?.status ?? "unknown";
  return last ? `exit ${status}: ${last.slice(0, 160)}` : `exit ${status}`;
}

/**
 * Run one check; retry only `console-build`, and only once.
 *
 * `runOnce(check)` returns `{ status, output, ... }`. The returned `result` is the attempt that counts
 * (the retry when one happened), so the caller records a failure only after the retry has also failed.
 */
export async function runCheckWithConsoleBuildRetry(check, runOnce, { allowed = defaultAllowed, log = console.log } = {}) {
  const first = await runOnce(check);
  if (check.id !== CONSOLE_BUILD_ID || allowed(check, first)) {
    return { result: first, firstResult: first, retried: false };
  }

  log(`console-build failed (${consoleBuildFailureReason(first)}) — retrying once`);
  for (const line of String(first.output ?? "").split("\n").slice(-8)) {
    if (line.trim()) log(`        ${line}`);
  }

  const retry = await runOnce(check);
  if (allowed(check, retry)) {
    log("console-build retry succeeded");
  } else {
    log(`console-build retry failed (${consoleBuildFailureReason(retry)})`);
  }
  return { result: retry, firstResult: first, retried: true };
}
