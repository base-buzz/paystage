#!/usr/bin/env node
/**
 * The live caller (#735): 2–3 real calls an hour against the free preview, randomly, labelled as ours.
 *
 * The operator's ask: *"allocate one of our loadgen wallet/script/ghworker to make calls randbetween 2-3 per hour — lets see it actually working with real
 * calls."* This script is the decision, the call and the record; the workflow is only the clock.
 *
 * **The dice come first.** Three cron ticks an hour fire this script, and each one rolls: with a target of 2.5 calls/hour across three ticks, a call
 * happens on roughly five of every six ticks — but the *pattern* is random, so the series is 2, 3, 4, 1, 2, 3 calls an hour rather than a metronome. An
 * evenly spaced caller is the one a watcher spots in a minute.
 *
 * **Provenance is recorded as a plain fact, never as a caveat** (rule 3): the user agent names this worker and `x-paystage-source: dev-loadgen` is sent,
 * so `events.source` says what it is. There is no apology in the body and no "test" label, because a call we make is a legitimate call — the requirement
 * is that an aggregate can state what it includes, not that the call explains itself.
 *
 *   node scripts/intel402-live-calls.mjs            # roll, then call or skip
 *   node scripts/intel402-live-calls.mjs --force    # call regardless of the dice (a manual check)
 *   INTEL402_CALLS_URL=… node scripts/intel402-live-calls.mjs   # against a preview host
 *
 * Exit 0 either way: a skip is a successful tick. Exit 2 when the call itself failed, so the run is visibly red rather than quietly empty.
 */
import { readProvenSnapshot } from "./lib/snapshot-proof.mjs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, "..");
const CATALOGUE = join(ROOT, "apps/console/src/lib/directory.generated.json");
const BASE = process.env.INTEL402_CALLS_URL ?? "https://api.paystage.xyz";
const SOURCE = "dev-loadgen";
const USER_AGENT = "paystage-live-caller/1.0 (+https://paystage.xyz; operator's own worker)";

/** 2.5 an hour across three ticks: five-in-six per tick lands the daily count inside 48–72 without ever being regular. */
const CALL_PROBABILITY = 5 / 6;

function roll() {
  return Math.random() < CALL_PROBABILITY;
}

/** Hosts with a live price only: a call that asks about a host nobody priced answers nothing. */
function pricedHosts() {
  const rows = readProvenSnapshot(CATALOGUE).rows ?? [];
  const priced = rows.filter((row) => typeof row.priceUsd === "number" && row.priceUsd > 0 && row.challengeCorrect !== false);
  return priced.length > 0 ? priced : rows.filter((row) => typeof row.host === "string");
}

const force = process.argv.includes("--force") || process.env.FORCE === "1";
if (force || roll()) {
  const hosts = pricedHosts();
  const pick = hosts[Math.floor(Math.random() * hosts.length)];
  const route = ["seller", "cost", "category"][Math.floor(Math.random() * 3)];
  const url = `${BASE.replace(/\/$/, "")}/v1/intel402/${route}?host=${encodeURIComponent(pick.host)}`;

  const started = Date.now();
  let status = 0;
  let body = "";
  try {
    /**
     * The source travels in the header telemetry reads and in the body, because a proxy can strip a header and the record should survive either way. It is
     * a fact about who called, not a warning about the call.
     */
    const res = await fetch(url, {
      method: "POST",
      headers: {
        "user-agent": USER_AGENT,
        "x-paystage-source": SOURCE,
        "content-type": "application/json",
      },
      body: JSON.stringify({ caller: "operator-live-worker", source: SOURCE }),
    });
    status = res.status;
    body = (await res.text()).slice(0, 400);
    console.log(`intel402-live: POST /v1/intel402/${route} host=${pick.host} → ${status} in ${Date.now() - started}ms`);
    console.log(`intel402-live: x-intel402-mode=${res.headers.get("x-intel402-mode") ?? "-"} cap=${res.headers.get("x-intel402-cap") ?? "-"} remaining=${res.headers.get("x-intel402-remaining") ?? "-"}`);
    console.log(`intel402-live: body ${body.replace(/\s+/g, " ").slice(0, 220)}`);
    /** A 429 is a **successful observation**: the cap is the thing this row wants seen at least once. */
    if (status === 429) console.log("intel402-live: cap hit — recorded, which is the point of the exercise");
    else if (status !== 200) {
      console.error(`intel402-live: unexpected status ${status} — the free preview should answer 200`);
      process.exit(2);
    }
  } catch (error) {
    console.error(`intel402-live: the call failed — ${error instanceof Error ? error.message : String(error)}`);
    process.exit(2);
  }
  console.log(`intel402-live: done (${status}) at ${new Date().toISOString()}`);
} else {
  console.log(`intel402-live: skipped this tick (probability ${CALL_PROBABILITY}) — a skip is a successful tick`);
}
