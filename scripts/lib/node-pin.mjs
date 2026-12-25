/**
 * One Node major for the local gate and the CI workflow (#1987).
 *
 * The z440 gate runs on whatever `node` is installed there, while `.github/workflows/ci.yml` pins the
 * runner's Node version. A gate that runs a different major from CI is a different gate: it can be
 * green on syntax or APIs CI rejects, or red on behaviour CI never runs. This module keeps the pin
 * in one place (`.nvmrc`) and checks both the workflow and the running process against it.
 */
export function parseWorkflowNodeVersions(workflowText) {
  const versions = [];
  for (const line of String(workflowText).split("\n")) {
    const match = /^\s*node-version:\s*["']?([0-9]+)(?:\.[0-9]+)?["']?\s*(?:#.*)?$/.exec(line);
    if (match) versions.push(match[1]);
  }
  return versions;
}

export function evaluateNodePin({ workflowText, nvmrcText, current }) {
  const workflowVersions = parseWorkflowNodeVersions(workflowText);
  const pinMajor = String(nvmrcText).trim().replace(/^v/, "").split(".")[0];
  const currentNode = String(current).replace(/^v/, "").split(".")[0];
  const problems = [];

  if (!/^[0-9]+$/.test(pinMajor)) problems.push(".nvmrc does not name a Node major");
  if (workflowVersions.length === 0) problems.push(".github/workflows/ci.yml has no node-version entry");
  const drift = [...new Set(workflowVersions.filter((version) => version !== pinMajor))];
  if (drift.length > 0) {
    problems.push(`ci.yml pins Node ${drift.join(", ")} while .nvmrc pins ${pinMajor || "nothing"}`);
  }
  const localMismatch = currentNode !== pinMajor;
  if (localMismatch) {
    problems.push(`this gate is running Node ${currentNode} while ci.yml/.nvmrc pin Node ${pinMajor || "nothing"}`);
  }

  return { ok: problems.length === 0, problems, workflowVersions, pinMajor, currentNode, localMismatch };
}
