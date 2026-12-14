#!/usr/bin/env node
/**
 * One paid model call, one ledger row (#1224).
 *
 *   bin/with-secret OPENGATEWAY_KEY node bin/paid-call.mjs \
 *     --model google/gemini-3-flash-preview \
 *     --caller research --call-id r374-review \
 *     --prompt "Read this and name the one thing that would falsify it: …"
 *
 * Why a wrapper and not `fetch` in every script: the provider sees an API key and cannot say which lane spent the
 * money. The caller knows. This wrapper is the one place that sees both the response's `usage` block and the
 * gateway's live pricing window, so it can copy the tokens, the window and the computed `usd` into
 * `docs/state/spend.jsonl` before the answer reaches the caller. A direct gateway `fetch` bypasses the meter; the
 * check in `bin/check-spend-ledger.mjs` scans this tree for one.
 *
 * **Unknown is not zero.** If the catalogue has no price for the model, or the response has no usage block, the row
 * carries `usd: null` and an `unpriced` reason. It is still written. An absent row and a free call are different
 * facts, and a ledger that reports `$0.00` for an unpriced call is worse than no ledger.
 *
 * The models catalogue is fetched at call time rather than compiled in: the provider owns the window, and a rate in
 * this file would be stale by the next schedule change (rule 28). The `/v1/models` call is free and is not ledgered.
 *
 * Exit 0 recorded (or `--dry-run`) · 1 the call failed · 2 usage/key. The answer goes to stdout; the spend row goes to
 * stderr unless `--json` is set, so a caller can still pipe the answer.
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  CALLERS,
  DEFAULT_CAP_USD,
  DEFAULT_MODELS_URL,
  REPOS,
  appendRow,
  fetchModels,
  ledgerPath,
  makeRow,
  pricingFor,
  summarize,
} from "./lib/spend-ledger.mjs";

const argv = process.argv.slice(2);
const flag = (name, fallback = null) => {
  const index = argv.indexOf(`--${name}`);
  return index === -1 ? fallback : (argv[index + 1] ?? fallback);
};
const has = (name) => argv.includes(`--${name}`);

const model = flag("model");
const promptFile = flag("prompt-file");
const promptFlag = flag("prompt");
const caller = flag("caller", "subagent");
const callId = flag("call-id", `${process.env.DSH_SESSION_ID ?? "unknown"}-${Date.now()}`);
const repo = flag("repo", "paystage");
const ledger = ledgerPath(flag("ledger"));
const modelsUrl = flag("models-url", DEFAULT_MODELS_URL);
const maxTokens = Number(flag("max-tokens", "6000"));
const temperature = flag("temperature") === null ? null : Number(flag("temperature"));
const system = flag("system", "Answer directly and briefly. State uncertainty plainly. Do not agree for politeness.");
const jsonOut = has("json");
const dryRun = has("dry-run");
const note = flag("note");

function usage(message) {
  console.error(`paid-call: ${message}`);
  console.error('usage: paid-call --model <id> (--prompt "…" | --prompt-file <path>) [--caller subagent] [--call-id …] [--repo paystage] [--ledger path] [--max-tokens 6000] [--allow-unpriced] [--json] [--dry-run]');
  process.exit(2);
}

if (!model) usage("--model is required");
if (!Number.isInteger(maxTokens) || maxTokens < 1) usage("--max-tokens must be a positive integer");
if (temperature !== null && (!Number.isFinite(temperature) || temperature < 0 || temperature > 2)) {
  usage("--temperature must be a number between 0 and 2");
}
if (!CALLERS.includes(caller)) usage(`--caller must be one of ${CALLERS.join(", ")}`);
if (!REPOS.includes(repo)) usage(`--repo must be one of ${REPOS.join(", ")}`);

let prompt = promptFlag;
if (promptFile) prompt = readFileSync(resolve(promptFile), "utf8");
if (!prompt && !process.stdin.isTTY) {
  try {
    prompt = readFileSync(0, "utf8");
  } catch {
    /* no stdin is not an error until the prompt is still empty */
  }
}
if (!prompt || !String(prompt).trim()) usage("a prompt is required (--prompt, --prompt-file, or stdin)");

const key = process.env.OPENGATEWAY_KEY;
if (!key) usage("OPENGATEWAY_KEY is unset — run under bin/with-secret OPENGATEWAY_KEY");

const startedAt = new Date().toISOString();
let models;
try {
  models = await fetchModels({ key, url: modelsUrl });
} catch (error) {
  console.error(`paid-call: could not read the gateway pricing catalogue: ${String(error.message).slice(0, 240)}`);
  process.exit(1);
}

const priced = pricingFor(models, model, { at: startedAt, sourceUrl: modelsUrl });
if (!priced.model && !has("allow-unpriced")) {
  console.error(`paid-call: ${model} is not in the gateway's catalogue — refusing to spend on a model with no known price`);
  console.error("paid-call: pass --allow-unpriced to make the call and record it with usd:null");
  console.error(`paid-call: available: ${models.map((entry) => entry.id).join(", ")}`);
  process.exit(1);
}
if (priced.status === "retired") {
  console.error(`paid-call: ${model} is retired in the gateway's catalogue — refusing a call that will 404`);
  process.exit(1);
}
if (priced.window.source === "UNKNOWN" || priced.window.source === "EXPIRED") {
  console.error(`paid-call: ${model} has no live pricing window (${priced.window.source}); the call will be recorded unpriced`);
}

if (dryRun) {
  console.log(JSON.stringify({ model, caller, call_id: callId, repo, at: startedAt, window: priced.window, max_tokens: maxTokens }, null, 2));
  process.exit(0);
}

const body = {
  model,
  max_tokens: maxTokens,
  messages: [
    { role: "system", content: system },
    { role: "user", content: String(prompt) },
  ],
};
if (temperature !== null) body.temperature = temperature;

let response;
let responseBody;
try {
  response = await fetch("https://apis.opengateway.ai/v1/chat/completions", {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(180_000),
  });
  responseBody = await response.json().catch(() => ({}));
} catch (error) {
  console.error(`paid-call: the request failed before a response: ${String(error.message).slice(0, 240)}`);
  process.exit(1);
}

if (!response.ok) {
  console.error(`paid-call: HTTP ${response.status}: ${responseBody?.error?.message ?? "no error message"}`);
  console.error("paid-call: no row written — a failed call has no usage block and is not a paid call");
  process.exit(1);
}

const requestId = response.headers.get("x-request-id") ?? responseBody?.id ?? null;
const answer = responseBody?.choices?.[0]?.message?.content ?? "";

let row;
try {
  row = makeRow({
    at: startedAt,
    model,
    provider: "opengateway",
    usage: responseBody?.usage ?? null,
    window: priced.window,
    caller,
    callId,
    repo,
    requestId,
    note,
  });
  appendRow(ledger, row);
} catch (error) {
  /* The call was paid for. A ledger write that fails must not be silent: print the row so the caller can repair it. */
  console.error(`paid-call: THE CALL WAS MADE BUT THE ROW WAS NOT WRITTEN: ${String(error.message).slice(0, 240)}`);
  console.error(JSON.stringify(row ?? { model, at: startedAt, usage: responseBody?.usage ?? null, window: priced.window }));
  process.exit(1);
}

const summary = summarize([row], { now: new Date(startedAt), capUsd: Number(process.env.SPEND_CAP_USD ?? DEFAULT_CAP_USD), exists: true });
if (jsonOut) {
  console.log(JSON.stringify({ answer, row, spend: summary, ledger }, null, 2));
} else {
  if (answer) console.log(answer);
  console.error(`paid-call: ${row.usd === null ? `unpriced (${row.unpriced})` : `$${row.usd}`} · ${row.model} · ${row.call_id} · ${row.prompt_tokens ?? "?"}in/${row.completion_tokens ?? "?"}out · ledger ${ledger}`);
  console.error(summary.line);
}
