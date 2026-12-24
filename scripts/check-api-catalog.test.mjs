#!/usr/bin/env node
/**
 * Negative fixture for `scripts/check-api-catalog.mjs` (#1268).
 *
 * A guard that cannot fail is a guard nobody should trust. These cases break one promise at a
 * time — a dropped host rewrite, a missing route, a missing relation, a lost directory search
 * and a live 404 — and assert the guard names it.
 *
 *   node --test scripts/check-api-catalog.test.mjs
 *
 * No network; the live case uses a fake fetch.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { evaluateApiCatalogSources, evaluateApiCatalogLive, validateCatalog } from "./check-api-catalog.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const FILES = [
  "apps/console/src/lib/api-catalog.ts",
  "apps/console/next.config.ts",
  "apps/console/src/middleware.ts",
  "apps/console/src/app/api/health/route.ts",
  "apps/console/src/app/.well-known/api-catalog/route.ts",
  "apps/console/src/app/board-site/.well-known/api-catalog/route.ts",
  "apps/console/src/app/mint/.well-known/api-catalog/route.ts",
  "apps/console/src/app/directory.json/route.ts",
  "apps/console/src/lib/directory.ts",
  "scripts/uptime-probe.mjs",
];

function fixture() {
  const files = new Map(FILES.map((file) => [file, readFileSync(resolve(ROOT, file), "utf8")]));
  const read = (file) => files.get(file) ?? null;
  return { files, read };
}

test("the real tree passes every source assertion", () => {
  const { read } = fixture();
  const { assertions, problems } = evaluateApiCatalogSources(read);
  assert.deepEqual(problems, []);
  assert.ok(assertions.length >= 20);
});

test("a dropped 402board api-catalog rewrite is red and names the host", () => {
  const { files, read } = fixture();
  const config = files.get("apps/console/next.config.ts");
  files.set(
    "apps/console/next.config.ts",
    config.replace(/\s*boardRewrite\("\/\.well-known\/api-catalog"[^\n]*\n/, "\n"),
  );
  const { problems } = evaluateApiCatalogSources(read);
  assert.ok(problems.some((problem) => /402board\.com host rewrite/.test(problem)), problems.join("\n"));
});

test("a deleted mint api-catalog route is red", () => {
  const { files, read } = fixture();
  files.delete("apps/console/src/app/mint/.well-known/api-catalog/route.ts");
  const { problems } = evaluateApiCatalogSources(read);
  assert.ok(problems.some((problem) => /mint402\.xyz route.*is missing/.test(problem)), problems.join("\n"));
});

test("a builder that loses service-doc is red", () => {
  const { files, read } = fixture();
  const builder = files.get("apps/console/src/lib/api-catalog.ts");
  files.set("apps/console/src/lib/api-catalog.ts", builder.replace(/service-doc/g, "service-nope"));
  const { problems } = evaluateApiCatalogSources(read);
  assert.ok(problems.some((problem) => /builder carries service-doc/.test(problem)), problems.join("\n"));
});

test("a /directory.json that ignores query parameters is red", () => {
  const { files, read } = fixture();
  const route = files.get("apps/console/src/app/directory.json/route.ts");
  files.set(
    "apps/console/src/app/directory.json/route.ts",
    route.replace(/directorySearchPayload/g, "directoryPayload").replace(/searchParams/g, "ignored"),
  );
  const { problems } = evaluateApiCatalogSources(read);
  assert.ok(problems.some((problem) => /accepts query parameters/.test(problem)), problems.join("\n"));
});

test("an uptime probe that stops watching a catalog host is red", () => {
  const { files, read } = fixture();
  const uptime = files.get("scripts/uptime-probe.mjs");
  files.set("scripts/uptime-probe.mjs", uptime.replace("https://mint402.xyz/.well-known/api-catalog", "https://example.com/"));
  const { problems } = evaluateApiCatalogSources(read);
  assert.ok(problems.some((problem) => /uptime probe watches https:\/\/mint402\.xyz/.test(problem)), problems.join("\n"));
});

test("a catalog whose links leave its host is rejected", () => {
  const problem = validateCatalog(
    {
      linkset: [
        {
          anchor: "https://402board.com/",
          "service-desc": [{ href: "https://paystage.xyz/openapi.json", type: "application/json" }],
          "service-doc": [{ href: "https://402board.com/method", type: "text/html" }],
          status: [{ href: "https://402board.com/api/health", type: "application/json" }],
        },
      ],
    },
    "https://402board.com",
  );
  assert.match(problem ?? "", /service-desc href .* is not on https:\/\/402board\.com/);
});

test("--live reports a 404 as a failure", async () => {
  const fakeFetch = async (url) => {
    if (String(url).endsWith("/.well-known/api-catalog")) {
      return new Response("not found", { status: 404, headers: { "content-type": "text/plain" } });
    }
    return new Response("{}", { status: 200, headers: { "content-type": "application/json" } });
  };
  const { problems } = await evaluateApiCatalogLive(fakeFetch);
  assert.ok(problems.some((problem) => /402board\.com.*HTTP 404, not 200/.test(problem)), problems.join("\n"));
  assert.ok(problems.some((problem) => /mint402\.xyz.*HTTP 404, not 200/.test(problem)), problems.join("\n"));
});
