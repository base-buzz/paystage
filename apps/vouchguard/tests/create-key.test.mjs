import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import {
  DEFAULT_CONSOLE_ORIGIN,
  VOUCHGUARD_PROPERTY,
  consoleOriginFor,
  proxyCreateKey,
} from "../src/lib/key-service.ts";

/**
 * #1632 — the vouchguard.app `+ Create Key` CTA and its proxy into the shared account layer.
 *
 * The browser only talks to this Worker; the route forwards to the console's
 * `POST /api/developers/apps` with `property: "vouchguard.app"` and returns the one-time key.
 * There is no DOM renderer in this test runner, so the component checks the load-bearing
 * sentences/markers in source and the route/proxy logic is exercised directly.
 */

const SITE = join(import.meta.dirname, "..");
const read = (...parts) => readFileSync(join(SITE, ...parts), "utf8");
const COMPONENT = read("src/components/create-key-button.tsx");
const ROUTE = read("src/app/api/keys/route.ts");
const HOME = read("src/app/page.tsx");
const VERIFY = read("src/app/verify/page.tsx");

function stripComments(source) {
  return source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
}

test("the CTA labels and once-only copy are the shared ones", () => {
  assert.ok(COMPONENT.includes('"+ Create Key"') || COMPONENT.includes("+ Create Key"));
  assert.ok(COMPONENT.includes("Sign in with Ethereum to claim"));
  assert.match(COMPONENT, /shown once/i);
  assert.match(COMPONENT, /data-create-key/);
  assert.match(COMPONENT, /data-property/);
  assert.match(COMPONENT, /data-create-key-dialog/);
  assert.match(COMPONENT, /data-create-key-value/);
  assert.match(COMPONENT, /property = "vouchguard\.app"/);
});

test("the key lives only in component state, never in browser storage or a URL", () => {
  const code = stripComments(COMPONENT);
  assert.doesNotMatch(code, /localStorage|sessionStorage|document\.cookie/);
  assert.match(code, /usePathname/);
  assert.match(code, /addEventListener\("pagehide"/);
  assert.match(code, /event\.persisted/);
  assert.match(code, /createPortal/);
  assert.doesNotMatch(code, /window\.location\.(?:href|search)\s*=.*key/);
  assert.doesNotMatch(code, /location\.hash|location\.search\s*=\s*`.*key/);
});

test("one click creates the key with no session through this app's proxy", () => {
  const code = stripComments(COMPONENT);
  assert.match(code, /fetch\("\/api\/keys"/);
  assert.match(code, /credentials:\s*"omit"/);
  assert.match(code, /method:\s*"POST"/);
  assert.doesNotMatch(code, /signInWithWallet\(/); // key creation does not call the wallet
  assert.match(code, /claimInPopup/);
  assert.match(code, /postMessage\(\{\s*type:\s*CLAIM_MESSAGE_KEY/);
  assert.match(code, /Sign in with Ethereum to claim/);
});

test("the SIWE claim opens the console handoff and never puts the key in the URL", () => {
  const code = stripComments(COMPONENT);
  assert.match(code, /\/developers\/claim\?origin=/);
  assert.doesNotMatch(code, /\/developers\/claim.*key/);
  assert.match(code, /paystage-claim-ready/);
  assert.match(code, /paystage-claim-result/);
  assert.match(code, /window\.open\(url/);
  assert.match(code, /event\.origin !== origin/);
});

test("both public headers render the one shared component at the top-right", () => {
  for (const [name, page] of [["home", HOME], ["verify", VERIFY]]) {
    assert.match(page, /import \{ CreateKeyButton \} from "@\/components\/create-key-button"/, name);
    assert.match(page, /<CreateKeyButton[\s\S]*property="vouchguard\.app"/, name);
    assert.match(page, /consoleOrigin=\{consoleOrigin\}/, name);
  }
  assert.ok(HOME.indexOf("<CreateKeyButton") > HOME.indexOf("Dashboard"), "home CTA is the right-most action");
  assert.ok(VERIFY.indexOf("<CreateKeyButton") > VERIFY.indexOf("Dashboard"), "verify CTA is the right-most action");
});

test("the proxy always creates on vouchguard.app and returns the key once with no-store", async () => {
  assert.equal(VOUCHGUARD_PROPERTY, "vouchguard.app");
  assert.equal(DEFAULT_CONSOLE_ORIGIN, "https://paystage.xyz");
  assert.equal(consoleOriginFor({}), "https://paystage.xyz");
  assert.equal(consoleOriginFor({ PAYSTAGE_CONSOLE_ORIGIN: "http://127.0.0.1:3100/" }), "http://127.0.0.1:3100");

  const calls = [];
  const fetchImpl = async (url, init = {}) => {
    calls.push({ url: String(url), init });
    return new Response(
      JSON.stringify({ ok: true, key: "psk_" + "c".repeat(48), app: { id: "a".repeat(24), property: "vouchguard.app" } }),
      { status: 201, headers: { "content-type": "application/json" } },
    );
  };
  const result = await proxyCreateKey({ origin: "http://127.0.0.1:3100", fetchImpl });
  assert.equal(result.status, 201);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, "http://127.0.0.1:3100/api/developers/apps");
  assert.equal(calls[0].init.method, "POST");
  assert.deepEqual(JSON.parse(calls[0].init.body), { property: "vouchguard.app" });

  const failed = await proxyCreateKey({
    origin: "http://127.0.0.1:3100",
    fetchImpl: async () => {
      throw new Error("offline");
    },
  });
  assert.equal(failed.status, 502);
  assert.deepEqual(failed.body, { error: "key_service_unavailable" });
});

test("the route reads no body, caches nothing, and sends no-store", () => {
  assert.match(ROUTE, /export async function POST\(\)/);
  assert.doesNotMatch(ROUTE, /request\.json|await request\.text/);
  assert.match(ROUTE, /proxyCreateKey\(\)/);
  assert.match(ROUTE, /"cache-control": "no-store"/);
  assert.ok(ROUTE.includes('"x-content-type-options": "nosniff"'));
});
