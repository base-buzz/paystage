/**
 * One phase ledger for `scripts/ci-local.mjs` (#1987).
 *
 * ci-local used to narrate installs, builds and checks as it went, and a fresh worktree could skip a check
 * because a file was absent while a prepared checkout failed it because an old file was present. The
 * manifest is the single statement of what this run installed, built and skipped, and
 * `shouldExpectBuilt` is the one rule behind whether a check that reads build output may fail.
 */
export function createManifest({ mode, node, workflowNode }) {
  return { mode, node, workflowNode, installed: [], built: [], skipped: [], failed: [] };
}

function add(list, entry) {
  if (!list.includes(entry)) list.push(entry);
}

export function recordInstalled(manifest, name, detail = "") {
  add(manifest.installed, detail ? `${name} (${detail})` : name);
}

export function recordBuilt(manifest, name, detail = "") {
  add(manifest.built, detail ? `${name} (${detail})` : name);
}

export function recordSkipped(manifest, name, reason = "") {
  add(manifest.skipped, reason ? `${name} (${reason})` : name);
}

export function recordFailed(manifest, name, reason = "") {
  add(manifest.failed, reason ? `${name} (${reason})` : name);
}

/**
 * A check that reads build output may fail only when the build was expected in this run **and** it ran.
 * A prepared checkout's stale output is not evidence that this run built anything.
 */
export function shouldExpectBuilt(phase) {
  return Boolean(phase && phase.expected === true && phase.ran === true);
}

export function renderManifest(manifest) {
  const format = (entries) => (entries.length > 0 ? entries.join("; ") : "none");
  const lines = [
    `ci-local manifest (${manifest.mode}, node ${manifest.node}${manifest.workflowNode ? `, ci.yml pins ${manifest.workflowNode}` : ""})`,
    `  installed: ${format(manifest.installed)}`,
    `  built: ${format(manifest.built)}`,
    `  skipped: ${format(manifest.skipped)}`,
  ];
  if (manifest.failed?.length > 0) lines.push(`  failed: ${format(manifest.failed)}`);
  return lines.join("\n");
}
