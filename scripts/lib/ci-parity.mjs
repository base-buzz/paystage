/**
 * Parity between the shared check list (`ci/checks.json`), local CI (`scripts/ci-local.mjs`) and the
 * three push/PR workflows (`ci.yml`, `console-ci.yml`, `deploy-console.yml`).
 *
 * Two directions are enforced (#2098):
 *   workflow → local : every workflow check must exist in the list and be runnable by ci-local;
 *                     a workflow command absent from the list (and so from local CI) is a failure.
 *   local → workflow : every local-only check must be in a workflow or carry a documented reason
 *                     (in the manifest's localOnlyReason or docs/runbooks/ci-local-local-only.md).
 *
 * Path scoping is checked too: the manifest's trigger paths must equal the workflow's push/PR path
 * filters, and a sample path for every trigger must select that workflow's checks (or the full set).
 */
import {
  allWorkflowCheckIds,
  checkById,
  pathMatches,
  samplePathForGlob,
  selectChecksForPaths,
  validateManifest,
  WORKFLOW_FILES,
  workflowCheckIds,
} from "./ci-checks.mjs";

const norm = (text) => String(text).replace(/\s+/g, " ").trim();

/** Script checks ci-local invokes by name (`check-*`, `gen-*`, `derive-*`, `probe-*`, `sweep-*`, `conformance-*`). */
export function localScripts(source) {
  const names = new Set();
  const pattern = /["']((?:check|gen|derive|probe|sweep|conformance)[A-Za-z0-9_-]+\.mjs)(?:\s[^"']*)?["']/g;
  for (const match of String(source).matchAll(pattern)) names.add(match[1]);
  return [...names].sort();
}

/** Parse `docs/runbooks/ci-local-local-only.md`: `## <id> — <reason>` sections listing backticked script names. */
export function parseLocalOnlyDoc(markdown) {
  const entries = new Map();
  const problems = [];
  const sections = String(markdown ?? "").split(/^(?=## )/m).filter((s) => s.startsWith("## "));
  for (const section of sections) {
    const heading = /^##\s+([a-z0-9-]+)\s+—\s+(.+)$/m.exec(section);
    if (!heading || !heading[2].trim()) {
      problems.push(`local-only section has no reason sentence: ${section.split("\n")[0]}`);
      continue;
    }
    for (const match of section.matchAll(/`([^`]+\.mjs)`/g)) {
      const name = match[1].replace(/^scripts\//, "").replace(/^bin\//, "bin/");
      if (entries.has(name)) problems.push(`local-only check listed twice: ${name}`);
      else entries.set(name, { reason: heading[2].trim(), section: heading[1] });
    }
  }
  return { entries, problems };
}

export function scriptBasename(run) {
  const match = /(?:^|\s)((?:scripts|bin|examples|starter)\/[A-Za-z0-9_./-]+\.mjs)/.exec(String(run));
  if (match) return match[1];
  const bare = /(?:^|\s)([A-Za-z0-9_.-]+\.mjs)(?:\s|$)/.exec(String(run));
  return bare ? `scripts/${bare[1]}` : null;
}

function commandInLocal(check, source) {
  if (!check || !source) return false;
  if (String(source).includes(norm(check.run))) return true;
  const base = scriptBasename(check.run);
  if (!base) return false;
  const name = base.split("/").pop();
  return String(source).includes(name);
}

/** Whether ci-local wires the shared machine-readable list rather than keeping a separate list. */
export function usesSharedList(source) {
  const text = String(source ?? "");
  const reads = /ci\/checks\.json|ci-checks\.mjs|readManifest/.test(text);
  const selects = /selectChecksForPaths|run-ci-checks\.mjs/.test(text);
  return reads && selects;
}

/** Parse the `on:` trigger paths from a workflow. Push/PR with no paths means `**`. */
export function parseWorkflowTriggers(text) {
  const lines = String(text).split("\n");
  let start = lines.findIndex((line) => /^on:\s*$/.test(line));
  if (start < 0) {
    const inline = lines.findIndex((line) => /^on:\s*\[/.test(line));
    if (inline < 0) return { triggers: [], relevantEvents: [], paths: [], pathsByEvent: {} };
    const list = lines[inline].replace(/^on:\s*\[|\]\s*$/g, "").split(",").map((s) => s.trim().replace(/^["']|["']$/g, "")).filter(Boolean);
    return { triggers: list, relevantEvents: list.filter((e) => e === "push" || e === "pull_request"), paths: ["**"], pathsByEvent: {} };
  }
  const triggers = [];
  const pathsByEvent = {};
  let event = null;
  let inPaths = false;
  for (let i = start + 1; i < lines.length; i += 1) {
    const line = lines[i];
    if (/^\S/.test(line)) break;
    const ev = /^ {2}([A-Za-z0-9_-]+):\s*(.*)$/.exec(line);
    if (ev) {
      event = ev[1];
      triggers.push(event);
      inPaths = false;
      if (/^paths:/.test(ev[2])) {
        const rest = ev[2].replace(/^paths:\s*/, "").trim();
        if (rest.startsWith("[")) {
          pathsByEvent[event] = rest.replace(/^\[|\]\s*$/g, "").split(",").map((s) => s.trim().replace(/^["']|["']$/g, "")).filter(Boolean);
        } else {
          pathsByEvent[event] = [];
          inPaths = true;
        }
      }
      continue;
    }
    if (!event) continue;
    if (/^ {4}paths:\s*/.test(line)) {
      const rest = line.replace(/^ {4}paths:\s*/, "").trim();
      if (rest.startsWith("[")) {
        pathsByEvent[event] = rest.replace(/^\[|\]\s*$/g, "").split(",").map((s) => s.trim().replace(/^["']|["']$/g, "")).filter(Boolean);
        inPaths = false;
      } else {
        pathsByEvent[event] = pathsByEvent[event] ?? [];
        inPaths = true;
      }
      continue;
    }
    if (/^ {4}[A-Za-z0-9_-]+:/.test(line)) {
      inPaths = false;
      continue;
    }
    if (inPaths) {
      const item = /^\s+-\s+["']?([^"'#]+?)["']?\s*(?:#.*)?$/.exec(line);
      if (item) pathsByEvent[event].push(item[1].trim());
    }
  }
  const relevantEvents = triggers.filter((t) => t === "push" || t === "pull_request");
  const sets = [];
  let wildcard = false;
  for (const ev of relevantEvents) {
    if (!(ev in pathsByEvent)) {
      wildcard = true;
      continue;
    }
    const list = pathsByEvent[ev] ?? [];
    if (list.includes("**")) {
      wildcard = true;
      continue;
    }
    sets.push(list);
  }
  let paths;
  if (wildcard) paths = ["**"];
  else {
    const unique = new Set();
    for (const list of sets) for (const p of list) unique.add(p);
    paths = [...unique];
  }
  return { triggers, relevantEvents, paths, pathsByEvent };
}

/** Split a workflow into jobs/steps with their effective `working-directory`. */
export function parseWorkflowSteps(text) {
  const lines = String(text).split("\n");
  const steps = [];
  let inJobs = false;
  let job = null;
  let jobDefaultCwd = ".";
  let step = null;
  const pushStep = () => {
    if (step && step.run) steps.push(step);
    step = null;
  };
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    if (/^jobs:\s*$/.test(line)) {
      inJobs = true;
      continue;
    }
    if (!inJobs) continue;
    const jobMatch = /^ {2}([A-Za-z0-9_-]+):\s*$/.exec(line);
    if (jobMatch) {
      pushStep();
      job = jobMatch[1];
      jobDefaultCwd = ".";
      continue;
    }
    if (!job) continue;
    if (/^ {4}defaults:\s*$/.test(line)) {
      for (let j = i + 1; j < Math.min(i + 8, lines.length); j += 1) {
        const wd = /^ {8}working-directory:\s*(.+)$/.exec(lines[j]);
        if (wd) {
          jobDefaultCwd = wd[1].trim().replace(/^["']|["']$/g, "");
          break;
        }
        if (/^ {4}\S/.test(lines[j])) break;
      }
      continue;
    }
    if (/^ {6}- /.test(line)) {
      pushStep();
      step = { job, name: "", cwd: jobDefaultCwd, run: "" };
    }
    if (!step) continue;
    let m;
    if ((m = /^ {6}- name:\s*(.+)$/.exec(line))) step.name = m[1].trim();
    else if ((m = /^ {8}name:\s*(.+)$/.exec(line))) step.name = m[1].trim();
    else if ((m = /^ {6}- working-directory:\s*(.+)$/.exec(line))) step.cwd = m[1].trim().replace(/^["']|["']$/g, "");
    else if ((m = /^ {8}working-directory:\s*(.+)$/.exec(line))) step.cwd = m[1].trim().replace(/^["']|["']$/g, "");
    else if ((m = /^ {6}- run:\s*(.*)$/.exec(line)) || (m = /^ {8}run:\s*(.*)$/.exec(line))) {
      const rest = m[1].trim();
      const keyIndent = /^ {6}- /.test(line) ? 8 : 8;
      if (rest === "|" || rest === ">" || rest === "|-" || rest === ">-") {
        const block = [];
        let j = i + 1;
        for (; j < lines.length; j += 1) {
          if (/^\s{8,}/.test(lines[j]) || lines[j].trim() === "") block.push(lines[j]);
          else break;
        }
        const nonBlank = block.filter((l) => l.trim() !== "");
        const strip = nonBlank.length ? Math.min(...nonBlank.map((l) => (/^(\s*)/.exec(l)[1].length))) : 0;
        step.run = block.map((l) => (l.trim() === "" ? "" : l.slice(strip))).join("\n").trim();
        i = j - 1;
      } else {
        step.run = rest;
      }
    }
  }
  pushStep();
  return steps;
}

/** Commands that are workflow plumbing, not checks: installs, deploy, secret piping, live smoke, build stamps. */
export function isInfrastructure(command) {
  const cmd = norm(command);
  if (/^(npm ci\b|npm install\b)/.test(cmd)) return true;
  if (/^npx wrangler\b/.test(cmd)) return true;
  if (/^npx next start\b/.test(cmd)) return true;
  if (/^node (?:(?:\.\.\/)+)?scripts\/gen-build-info\.mjs$/.test(cmd)) return true;
  return false;
}

/** Check-like lines a raw (non-runner) workflow step runs. */
export function rawStepCommands(step) {
  const out = [];
  for (const rawLine of String(step.run ?? "").split("\n")) {
    let line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    if (/^(set |if |for |done|fi|else|echo |cat |trap |sleep |curl |printf |exit |\}|\[)/.test(line)) continue;
    if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(line)) continue;
    if (!/^(node|npm|npx)\s/.test(line)) continue;
    line = line.replace(/\s*\|\|\s*true\s*$/, "");
    line = line.replace(/\s*>>?\s*\S+.*$/, "");
    line = line.replace(/\s*&\s*$/, "");
    line = line.replace(/\s*#.*$/, "");
    if (!line || isInfrastructure(line)) continue;
    out.push({ run: norm(line), cwd: step.cwd });
  }
  return out;
}

/** Every check id the workflow invokes through the shared runner. */
function runnerInvocations(step) {
  const out = [];
  for (const rawLine of String(step.run ?? "").split("\n")) {
    const line = rawLine.trim();
    const match = /(?:^|\s)node\s+scripts\/run-ci-checks\.mjs\b(.*)$/.exec(line);
    if (!match) continue;
    const args = match[1];
    const workflow = /--workflow\s+(\S+)/.exec(args)?.[1] ?? null;
    const sets = [...args.matchAll(/--set\s+([^\s]+)/g)].flatMap((m) => m[1].split(",").map((s) => s.trim()).filter(Boolean));
    const checks = [...args.matchAll(/--check\s+(\S+)/g)].map((m) => m[1]);
    out.push({ workflow, sets, checks, all: /(?:^|\s)--all(?:\s|$)/.test(args) });
  }
  return out;
}

/**
 * The parity guard. Returns `{ problems, corrected }`; `problems.length === 0` is the pass condition.
 */
export function parityProblems({ manifest, workflows, ciLocalSource, localOnlyMarkdown }) {
  const problems = [];
  const manifestProblems = validateManifest(manifest);
  if (manifestProblems.length) {
    return { problems: manifestProblems.map((p) => `manifest: ${p}`), localScripts: [], localOnly: [], workflowChecks: {} };
  }
  const byId = checkById(manifest);
  const localWired = usesSharedList(ciLocalSource);
  const { entries: localOnlyDoc, problems: docProblems } = parseLocalOnlyDoc(localOnlyMarkdown);
  problems.push(...docProblems);
  const declaredWorkflowIds = new Map();
  const observedWorkflowIds = new Map();

  for (const file of WORKFLOW_FILES) {
    const meta = manifest.workflows?.[file];
    if (!meta) {
      problems.push(`manifest has no entry for workflow ${file}`);
      continue;
    }
    const declared = workflowCheckIds(manifest, file);
    declaredWorkflowIds.set(file, new Set(declared));
    const text = workflows?.[file];
    if (typeof text !== "string") {
      problems.push(`workflow ${file} is missing`);
      continue;
    }
    const triggers = parseWorkflowTriggers(text);
    if (triggers.relevantEvents.length === 0) problems.push(`${file}: no push/pull_request trigger found`);
    const manifestTriggers = new Set(meta.triggers ?? []);
    for (const event of triggers.relevantEvents) {
      if (!manifestTriggers.has(event)) problems.push(`${file}: workflow triggers on ${event} but the shared list does not list it`);
    }
    for (const event of manifestTriggers) {
      if ((event === "push" || event === "pull_request") && !triggers.relevantEvents.includes(event)) {
        problems.push(`${file}: shared list lists trigger ${event} but the workflow does not`);
      }
    }
    const workflowPaths = new Set(triggers.paths);
    const manifestPaths = new Set(meta.paths ?? []);
    for (const path of workflowPaths) {
      if (!manifestPaths.has(path)) problems.push(`${file}: trigger path "${path}" is missing from the shared list, so local CI would not run this workflow's checks for it`);
    }
    for (const path of manifestPaths) {
      if (!workflowPaths.has(path)) problems.push(`${file}: shared list trigger path "${path}" is not in the workflow`);
    }

    const steps = parseWorkflowSteps(text);
    const invokedSets = new Set();
    const observed = new Set();
    const checkLocallyCovered = (check, context) => {
      if (check.local === false) {
        problems.push(`${context}: check ${check.id} is marked local:false; every workflow check must be runnable locally`);
        return;
      }
      if (localWired) return;
      if (!commandInLocal(check, ciLocalSource)) {
        problems.push(`${context}: check ${check.id} (${check.run}) is not run by local CI`);
      }
    };

    for (const step of steps) {
      if (!step.run) continue;
      const invocations = runnerInvocations(step);
      if (invocations.length) {
        for (const invocation of invocations) {
          if (invocation.workflow && invocation.workflow !== file) {
            problems.push(`${file}: run-ci-checks points at workflow ${invocation.workflow}`);
          }
          const sets = invocation.all ? Object.keys(meta.sets ?? {}) : invocation.sets;
          if (!invocation.all && sets.length === 0 && invocation.checks.length === 0) {
            problems.push(`${file}: run-ci-checks invocation has no --set, --check or --all`);
          }
          for (const setName of sets) {
            invokedSets.add(setName);
            const ids = meta.sets?.[setName];
            if (!Array.isArray(ids)) {
              problems.push(`${file}: run-ci-checks invokes unknown set ${setName}`);
              continue;
            }
            for (const id of ids) {
              observed.add(id);
              const check = byId.get(id);
              if (check) checkLocallyCovered(check, file);
            }
          }
          for (const id of invocation.checks) {
            observed.add(id);
            const check = byId.get(id);
            if (!check) problems.push(`${file}: run-ci-checks --check unknown id ${id}`);
            else checkLocallyCovered(check, file);
          }
        }
        continue;
      }
      for (const raw of rawStepCommands(step)) {
        const match = manifest.checks.find((check) => check.cwd === raw.cwd && norm(check.run) === raw.run);
        if (!match) {
          problems.push(`${file}: workflow command is not in the shared list (so it is not run locally): ${raw.run} (cwd ${raw.cwd})`);
          continue;
        }
        if (!declared.includes(match.id)) {
          problems.push(`${file}: workflow runs ${match.id} literally but the shared list does not assign that check to ${file}`);
        }
        observed.add(match.id);
        checkLocallyCovered(match, file);
      }
    }

    for (const id of meta.literalChecks ?? []) {
      if (!observed.has(id)) problems.push(`${file}: shared list marks ${id} as a literal workflow step, but the workflow does not run it`);
    }
    for (const setName of Object.keys(meta.sets ?? {})) {
      if (!invokedSets.has(setName)) problems.push(`${file}: shared list set "${setName}" is not invoked by the workflow`);
    }
    for (const id of declared) {
      if (!observed.has(id)) problems.push(`${file}: shared list check ${id} is never invoked by the workflow file`);
    }
    observedWorkflowIds.set(file, observed);

    for (const pattern of triggers.paths) {
      const sample = samplePathForGlob(pattern);
      const selection = selectChecksForPaths(manifest, [sample]);
      const missing = declared.filter((id) => !selection.ids.includes(id));
      if (missing.length) {
        problems.push(
          `${file}: trigger path "${pattern}" (sample ${sample}) does not select ${missing.slice(0, 5).join(", ")}${missing.length > 5 ? ` (+${missing.length - 5} more)` : ""} locally — path-scoped checks must cover every triggering path or fall back to the full set`,
        );
      }
    }
  }

  const workflowReferenced = new Set(allWorkflowCheckIds(manifest));
  const localOnlyManifestChecks = manifest.checks.filter((check) => !workflowReferenced.has(check.id));
  for (const check of localOnlyManifestChecks) {
    const base = scriptBasename(check.run);
    const documented = (typeof check.localOnlyReason === "string" && check.localOnlyReason.trim() !== "") || (base && localOnlyDoc.has(base.split("/").pop()));
    if (!documented) {
      problems.push(`local check ${check.id} (${check.run}) is not in any workflow and has no documented local-only reason`);
    }
  }

  for (const script of localScripts(ciLocalSource)) {
    const inWorkflow = [...workflowReferenced].some((id) => {
      const check = byId.get(id);
      if (!check) return false;
      const base = scriptBasename(check.run);
      return base && (base === script || base.split("/").pop() === script);
    });
    if (inWorkflow) continue;
    if (localOnlyDoc.has(script)) continue;
    const inManifestLocalOnly = localOnlyManifestChecks.some((check) => {
      const base = scriptBasename(check.run);
      return base && base.split("/").pop() === script && check.localOnlyReason;
    });
    if (inManifestLocalOnly) continue;
    problems.push(`${script} runs in ci-local but is neither in a workflow nor documented local-only`);
  }

  if (!localWired) {
    for (const id of workflowReferenced) {
      const check = byId.get(id);
      if (!check) continue;
      if (check.local === false) continue; // already reported when observed; keep message once
      if (!commandInLocal(check, ciLocalSource)) problems.push(`workflow check ${id} (${check.run}) is absent from local CI`);
    }
  }

  return {
    problems,
    localScripts: localScripts(ciLocalSource),
    localOnlyManifestChecks,
    workflowReferenced: [...workflowReferenced],
    localWired,
    manifestPaths: Object.fromEntries(WORKFLOW_FILES.map((file) => [file, manifest.workflows[file]?.paths ?? []])),
  };
}
