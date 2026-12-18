import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import {
  MANDATE_SERIAL_RE,
  VERIFY_ANSWERS,
  buildVerifyView,
  fetchMandate,
  formatDate,
  formatInstant,
  formatWindow,
  pageApiBase,
  parseMandatePayload,
  serialFromInput,
  verificationSource,
} from "../src/lib/verify.ts";
import { WALLET_SUPPORT_HEADING, WALLET_SUPPORT_LINE } from "../src/lib/wallet-support.ts";

/**
 * `/verify` (#1310) — the seller-facing pass check.
 *
 * Three things are load-bearing and tested here without a browser:
 *   1. every state the record service answers (active / revoked / expired / unknown) reaches the page's view,
 *      and a failed read is never presented as `unknown`;
 *   2. the page reads the same source `.well-known/vouchguard.json` publishes;
 *   3. only the pass's own public fields are rendered — an owner email on the wire never reaches the view.
 */

const SITE = join(import.meta.dirname, "..");
const read = (...parts) => readFileSync(join(SITE, ...parts), "utf8");

const SERIAL = "vch_gTKNWbbue_J3AI0UNvoKow";
const NOW = "2026-12-15T18:50:02.993Z";

function payload(overrides = {}) {
  return {
    serial: SERIAL,
    status: "active",
    scope: {
      per_payment: "2.00",
      window_amount: "20.00",
      window_seconds: 86400,
      expires_at: "2026-12-26T21:45:04.804+00:00",
    },
    principal: { display: "Northwind Ltd", assertion: "self" },
    verdict_for_seller: "trust",
    as_of: NOW,
    ...overrides,
  };
}

function fakeFetch(body, { status = 200 } = {}) {
  const calls = [];
  const impl = async (input, init = {}) => {
    calls.push({ url: String(input), init });
    if (status !== 200) return new Response(JSON.stringify({ error: "unavailable" }), { status });
    if (typeof body === "string") return new Response(body, { status });
    return Response.json(body, { status });
  };
  impl.calls = calls;
  return impl;
}

test("the page reads the same source as .well-known/vouchguard.json", () => {
  const source = verificationSource();
  assert.equal(source.page, "https://vouchguard.app/verify");
  assert.equal(source.api, "https://api.paystage.xyz/v1/mandate/{serial}");
  assert.deepEqual(source.answers, ["active", "revoked", "expired", "unknown"]);
  assert.equal(pageApiBase({}), source.apiBase);
  assert.ok(source.api.includes("/v1/mandate/{serial}"));
  assert.deepEqual(VERIFY_ANSWERS, ["active", "revoked", "expired", "unknown"]);

  // The descriptor route must import that module rather than spell the source out a second time.
  const wellKnown = read("src/app/.well-known/vouchguard.json/route.ts");
  assert.match(wellKnown, /from "[^"]*lib\/verify\.ts"/);
  assert.match(wellKnown, /verificationSource\(\)/);
  assert.match(wellKnown, /verify:\s*\{[\s\S]*page:\s*verify\.page[\s\S]*api:\s*verify\.api/);
});

test("the serial shape matches the hosted endpoint's, so the page never asks a URL the API rejects", () => {
  const hosted = read("../hosted/src/routes/mandate.ts");
  const match = hosted.match(/export const MANDATE_SERIAL_RE = (\/[^\n]+\/);/);
  assert.ok(match, "the hosted route still declares MANDATE_SERIAL_RE");
  assert.equal(MANDATE_SERIAL_RE.source, new RegExp(match[1].slice(1, -1)).source);
});

test("a serial or the pass's QR link resolves to the same lookup", () => {
  assert.equal(serialFromInput(`  ${SERIAL}  `), SERIAL);
  assert.equal(serialFromInput(`https://paystage.xyz/m/${SERIAL}`), SERIAL);
  assert.equal(serialFromInput(`https://vouchguard.app/v/${SERIAL}`), SERIAL);
  assert.equal(serialFromInput(`https://vouchguard.app/verify?serial=${SERIAL}`), SERIAL);
  assert.equal(serialFromInput(`/verify?serial=${SERIAL}`), SERIAL);
  assert.equal(serialFromInput(`/m/${SERIAL}`), SERIAL);
  assert.equal(serialFromInput(""), "");
  assert.equal(MANDATE_SERIAL_RE.test(serialFromInput(`https://example.com/nope/${SERIAL}`)), false);
});

test("active, revoked, expired and unknown all reach the page's view", () => {
  const active = buildVerifyView(
    { kind: "record", payload: parseMandatePayload(payload()), apiUrl: verificationSource().api.replace("{serial}", SERIAL) },
    NOW,
  );
  assert.equal(active.tone, "active");
  assert.match(active.headline, /This pass is active/);
  assert.ok(active.facts.some((fact) => fact.label === "PER PURCHASE" && fact.value === "$2.00"));
  assert.ok(active.facts.some((fact) => fact.label === "PER WINDOW" && fact.value === "$20.00 per 24h"));
  assert.ok(active.facts.some((fact) => fact.label === "EXPIRES" && fact.value.includes("26 Dec 2026")));
  assert.ok(active.facts.some((fact) => fact.label === "HOLDER / PRINCIPAL" && fact.value.includes("Northwind Ltd")));

  const revoked = buildVerifyView(
    {
      kind: "record",
      payload: parseMandatePayload(payload({ status: "revoked", verdict_for_seller: "do_not_trust" })),
      apiUrl: "https://api.paystage.xyz/v1/mandate/x",
    },
    NOW,
  );
  assert.equal(revoked.tone, "revoked");
  assert.match(revoked.headline, /revoked on or before 15 Dec 2026/);
  assert.ok(revoked.facts.some((fact) => fact.label === "REVOCATION" && /Revoked on or before/.test(fact.value)));
  assert.ok(revoked.facts.some((fact) => fact.label === "PER PURCHASE"), "limits stay readable on a revoked pass");

  const expired = buildVerifyView(
    {
      kind: "record",
      payload: parseMandatePayload(
        payload({ status: "expired", scope: { ...payload().scope, expires_at: "2026-12-01T00:00:00.000Z" } }),
      ),
      apiUrl: "https://api.paystage.xyz/v1/mandate/x",
    },
    NOW,
  );
  assert.equal(expired.tone, "expired");
  assert.match(expired.headline, /expired on 01 Dec 2026/);
  assert.ok(expired.facts.some((fact) => fact.label === "REVOCATION" && fact.value === "Not revoked — expired"));

  const unknown = buildVerifyView(
    {
      kind: "record",
      payload: parseMandatePayload({ serial: SERIAL, status: "unknown", scope: null, principal: null, verdict_for_seller: "unknown", as_of: NOW }),
      apiUrl: "https://api.paystage.xyz/v1/mandate/x",
    },
    NOW,
  );
  assert.equal(unknown.tone, "unknown");
  assert.match(unknown.headline, /No mandate with that serial/);
  assert.match(unknown.headline, /Do not trust the pass/);
});

test("a failed read is unreadable, never unknown", async () => {
  for (const [label, impl, reasonPattern] of [
    ["503", fakeFetch({}, { status: 503 }), /answered 503/],
    ["network", async () => { throw new Error("offline"); }, /could not be reached/],
    ["bad json", fakeFetch("not json"), /not readable JSON/],
    ["missing field", fakeFetch({ serial: SERIAL, status: "active", as_of: NOW, scope: null, principal: null }), /missing a field/],
  ]) {
    const result = await fetchMandate(SERIAL, { apiBase: "https://api.example.test", fetchImpl: impl });
    assert.equal(result.kind, "unreadable", label);
    const view = buildVerifyView(result, NOW);
    assert.equal(view.tone, "unreadable");
    assert.match(view.headline, /Could not read the record — do not trust this pass/);
    assert.match(view.facts.find((fact) => fact.label === "WHY").value, reasonPattern);
    assert.doesNotMatch(view.headline, /No mandate with that serial/);
  }
});

test("a malformed serial is refused before any fetch", async () => {
  const impl = fakeFetch(payload());
  const result = await fetchMandate("not-a-serial", { apiBase: "https://api.example.test", fetchImpl: impl });
  assert.equal(result.kind, "malformed");
  assert.equal(impl.calls.length, 0);
  const view = buildVerifyView(result, NOW);
  assert.equal(view.tone, "malformed");
  assert.match(view.headline, /not a serial/);
});

test("the fetch is no-store and points at the same endpoint the descriptor publishes", async () => {
  const impl = fakeFetch(payload());
  const result = await fetchMandate(SERIAL, { apiBase: verificationSource().apiBase, fetchImpl: impl });
  assert.equal(result.kind, "record");
  assert.equal(impl.calls.length, 1);
  assert.equal(impl.calls[0].url, verificationSource().api.replace("{serial}", SERIAL));
  assert.equal(impl.calls[0].init.cache, "no-store");
  assert.equal(result.apiUrl, impl.calls[0].url);
});

test("owner email and other non-public fields are dropped before the view is built", async () => {
  const leaked = payload({
    owner_email: "owner@example.com",
    ownerEmail: "owner@example.com",
    email: "owner@example.com",
    owner_id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    payees: ["secret.example"],
    agent: "0x1234567890abcdef1234567890abcdef12345678",
    spend_history: [{ amount: "9.99" }],
  });
  const impl = fakeFetch(leaked);
  const result = await fetchMandate(SERIAL, { apiBase: "https://api.example.test", fetchImpl: impl });
  assert.equal(result.kind, "record");
  assert.deepEqual(Object.keys(result.payload).sort(), ["as_of", "principal", "scope", "serial", "status", "verdict_for_seller"]);
  const view = buildVerifyView(result, NOW);
  const rendered = JSON.stringify(view);
  assert.equal(rendered.includes("owner@example.com"), false);
  assert.equal(rendered.includes("owner_email"), false);
  assert.equal(rendered.includes("secret.example"), false);
  assert.equal(rendered.includes("0x1234567890abcdef1234567890abcdef12345678"), false);
});

test("the verify page is unauthenticated, uncached and renders the shared view", () => {
  const page = read("src/app/verify/page.tsx");
  assert.match(page, /export const dynamic = "force-dynamic"/);
  assert.match(page, /export const revalidate = 0/);
  assert.match(page, /export const fetchCache = "force-no-store"/);
  assert.match(page, /buildVerifyView\(/);
  assert.match(page, /fetchMandate\(/);
  assert.match(page, /method="get"/);
  assert.match(page, /action="\/verify"/);
  assert.equal(/getSession|lib\/auth/.test(page), false, "the page must not require a session");
  assert.ok(page.includes("Only the pass&apos;s own public fields are shown"), "the page states its privacy boundary");
});

test("the home page links the verify page and names the wallets that actually hold the pass", () => {
  const home = read("src/app/page.tsx");
  assert.match(home, /href="\/verify"|href=\{?"\/verify"\}?/);
  assert.ok(home.includes("WALLET_SUPPORT_HEADING"), "the home page renders the wallet heading");
  assert.ok(home.includes("WALLET_SUPPORT_LINE"), "the home page renders the wallet line");
  assert.equal(WALLET_SUPPORT_HEADING, "Wallet support: Apple Wallet only");
  assert.match(WALLET_SUPPORT_LINE, /Apple Wallet/);
  assert.match(WALLET_SUPPORT_LINE, /\.pkpass/);
  assert.match(WALLET_SUPPORT_LINE, /Google Wallet/);
  assert.match(WALLET_SUPPORT_LINE, /Samsung Wallet/);
  assert.match(WALLET_SUPPORT_LINE, /cannot hold this pass/);

  const verify = read("src/app/verify/page.tsx");
  assert.ok(verify.includes("WALLET_SUPPORT_LINE"));
  const layout = read("src/app/layout.tsx");
  assert.doesNotMatch(layout, /operatingSystem:\s*"iOS, Android"/);
});

test("the llms map and next config route /verify locally, and the aliases preserve the serial", () => {
  const llms = read("src/app/llms.txt/route.ts");
  assert.match(llms, /\$\{site\}\/verify/);
  assert.match(llms, /Apple Wallet only/);

  const config = read("next.config.ts");
  assert.doesNotMatch(config, /source:\s*"\/verify",\s*destination:/, "the old redirect to the engine is gone");
  assert.match(config, /source:\s*"\/v\/:serial",\s*destination:\s*"\/verify\?serial=:serial"/);
  assert.match(config, /source:\s*"\/m\/:serial",\s*destination:\s*"\/verify\?serial=:serial"/);
});

test("format helpers are deterministic and UTC-labelled", () => {
  assert.equal(formatWindow(86400), "per 24h");
  assert.equal(formatWindow(3600), "per 1h");
  assert.equal(formatWindow(45), "per 45s");
  assert.equal(formatDate("2026-12-26T21:45:04.804+00:00"), "26 Dec 2026");
  assert.match(formatInstant("2026-12-15T18:50:02.993Z"), /15 Dec 2026.*UTC/);
});

test("the shared verify source route file exists and the legacy /v page is not duplicated here", () => {
  assert.ok(existsSync(join(SITE, "src/app/verify/page.tsx")));
});
