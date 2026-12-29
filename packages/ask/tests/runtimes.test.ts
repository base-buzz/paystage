import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

/**
 * The done-when's three teammate runtimes, tested against the tarball `npm publish` would pack.
 *
 * The tarball is extracted into a fresh project with nothing else installed (the package has no
 * runtime dependencies, so `npm install` is not needed), then imported by:
 *   1. a Node agent that parses an ask and issues + verifies a real mandate;
 *   2. a serverless handler using Web `Request`/`Response` and the same functions;
 *   3. a browser app loading the standalone script with no imports at all.
 * Nothing reaches the network.
 */
const PACKAGES_ASK = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const REPO_ROOT = resolve(PACKAGES_ASK, "..", "..");
const RELEASE_WORKFLOW = join(REPO_ROOT, ".github/workflows/release.yml");
const PACKAGE_NAME = (JSON.parse(readFileSync(join(PACKAGES_ASK, "package.json"), "utf8")) as { name: string }).name;
let workspace = "";
let tarball = "";
let packageDir = "";

function runNode(args: string[], cwd: string): string {
  return execFileSync("node", args, { cwd, encoding: "utf8", timeout: 30_000 });
}

type PackEntry = { filename: string; name?: string; files: Array<{ path: string }> };

/**
 * `npm pack --json` changed shape in npm 12: npm 11 writes a one-entry array, npm 12 writes an
 * object keyed by package name. Read either so the runtime tests pass under both npm majors.
 */
function packEntry(packed: string, packageName = PACKAGE_NAME): PackEntry {
  const parsed = JSON.parse(packed) as unknown;
  if (Array.isArray(parsed)) {
    if (parsed.length === 0) throw new Error("npm pack --json returned an empty array");
    return parsed[0] as PackEntry;
  }
  if (parsed && typeof parsed === "object") {
    const entries = parsed as Record<string, PackEntry>;
    if (entries[packageName]) return entries[packageName];
    const values = Object.values(entries);
    if (values.length > 0) return values[0];
    throw new Error("npm pack --json returned an empty object");
  }
  throw new Error(`npm pack --json returned ${typeof parsed}, expected an array or an object`);
}

function pinnedNpmVersion(): string {
  const workflow = readFileSync(RELEASE_WORKFLOW, "utf8");
  const match = workflow.match(/^\s*NPM_VERSION:\s*["']?(\d+\.\d+\.\d+)["']?\s*$/m);
  if (!match) throw new Error(`${RELEASE_WORKFLOW} does not pin NPM_VERSION`);
  return match[1];
}

function runNpm(args: string[], cwd: string, cacheDir: string): string {
  return execFileSync("npm", args, {
    cwd,
    encoding: "utf8",
    timeout: 120_000,
    env: { ...process.env, npm_config_cache: cacheDir },
  });
}

beforeAll(() => {
  workspace = mkdtempSync(join(tmpdir(), "ask-runtimes-"));
  const packDir = join(workspace, "pack");
  mkdirSync(packDir, { recursive: true });
  const packed = runNpm(["pack", "--pack-destination", packDir, "--json"], PACKAGES_ASK, join(workspace, "npm-cache"));
  tarball = join(packDir, packEntry(packed).filename);
  const extractDir = join(workspace, "extract");
  mkdirSync(extractDir, { recursive: true });
  execFileSync("tar", ["xzf", tarball, "-C", extractDir]);
  packageDir = join(extractDir, "package");
});

afterAll(() => {
  if (workspace) rmSync(workspace, { recursive: true, force: true });
});

describe("@paystage/ask — the published tarball in three teammate runtimes", () => {
  it("packs what it declares: dist entry points, types, browser script and README, with zero runtime dependencies", () => {
    expect(existsSync(tarball)).toBe(true);
    const files = readdirSync(join(packageDir, "dist")).sort();
    expect(files).toContain("index.js");
    expect(files).toContain("index.d.ts");
    expect(files).toContain("browser.js");
    expect(files).toContain("browser.d.ts");
    expect(existsSync(join(packageDir, "README.md"))).toBe(true);
    expect(existsSync(join(packageDir, "ask.schema.json"))).toBe(true);
    expect(() => JSON.parse(readFileSync(join(packageDir, "ask.schema.json"), "utf8"))).not.toThrow();
    const shipped = JSON.parse(readFileSync(join(packageDir, "package.json"), "utf8")) as {
      dependencies?: Record<string, string>;
      exports?: Record<string, unknown>;
      files?: string[];
    };
    expect(shipped.dependencies ?? {}).toEqual({});
    expect(Object.keys(shipped.exports ?? {})).toEqual(expect.arrayContaining([".", "./browser", "./ask.schema.json"]));

    // The browser script must be loadable from a script tag with no build step: no imports at all.
    const browserJs = readFileSync(join(packageDir, "dist/browser.js"), "utf8");
    expect(browserJs).not.toMatch(/(?:^|\n)\s*import\s[\s\S]*?from\s+["']/);
    expect(browserJs).not.toMatch(/\brequire\s*\(/);
    // The main entry and every dist module must be Web-API only for a serverless bundle.
    for (const file of files.filter((name) => name.endsWith(".js"))) {
      const source = readFileSync(join(packageDir, "dist", file), "utf8");
      expect(source, file).not.toMatch(/["']node:/);
      expect(source, file).not.toMatch(/\brequire\s*\(/);
    }
  });

  it("imports in a Node agent and issues a real, verifiable mandate", () => {
    const runtime = join(workspace, "node-agent");
    mkdirSync(join(runtime, "node_modules", "@paystage"), { recursive: true });
    cpSync(packageDir, join(runtime, "node_modules", "@paystage", "ask"), { recursive: true });
    writeFileSync(join(runtime, "package.json"), JSON.stringify({ type: "module" }));
    writeFileSync(
      join(runtime, "agent.mjs"),
      `
import { parseAsk, resolveAsk, verifyMandateForAsk, renderAskText, issueMandateForAsk } from "@paystage/ask";
const ask = {
  askId: "ask_node_agent",
  seller: { host: "api.example.com", payee: "0x209693Bc6afc0C5328bA36FaF03C514EF312287C", name: "Example API" },
  resource: { method: "GET", url: "https://api.example.com/v1/price/ETH" },
  price: "0.02",
  currency: "USDC",
  cap: "5.00",
  period: "day",
  trust: { verifiedPayee: true, denyList: "clear", boardRow: "https://402board.com/seller/0x2096" },
  issuer: "stablecoin",
  as_of: "2026-12-14T08:52:11.000Z",
};
const parsed = parseAsk(ask);
const pair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
const jwk = await crypto.subtle.exportKey("jwk", pair.publicKey);
const now = new Date("2026-12-14T08:52:11.000Z");
const result = await resolveAsk(ask, "approve-for-period", {
  now,
  principal: "Northwind Ltd",
  agent: "shopping-agent-7",
  privateKey: pair.privateKey,
  kid: "k-node",
});
const verified = await verifyMandateForAsk(result.mandate, ask, {
  keys: [{ ...jwk, kid: "k-node", alg: "ES256" }],
  now,
});
const direct = await issueMandateForAsk(parsed, {
  now,
  principal: "Northwind Ltd",
  agent: "shopping-agent-7",
  privateKey: pair.privateKey,
  kid: "k-node",
  serial: "vch_node_direct_0123456789",
});
console.log(JSON.stringify({
  askId: parsed.askId,
  decision: result.decision,
  serial: result.mandate.serial,
  verified: verified.ok,
  scope: result.mandate.scope,
  direct: direct.v === 1 && typeof direct.signature === "string" && direct.signature.length > 10,
  text: renderAskText(ask).includes("0.02 USDC") && renderAskText(ask).includes("5.00 USDC"),
}));
`,
    );
    const out = runNode(["agent.mjs"], runtime).trim().split("\n").at(-1) ?? "";
    const result = JSON.parse(out);
    expect(result).toMatchObject({
      askId: "ask_node_agent",
      decision: "approve-for-period",
      verified: true,
      direct: true,
      text: true,
      scope: { per_payment: "0.02", window_amount: "5.00", window_seconds: 86_400 },
    });
    expect(result.serial).toMatch(/^vch_/);
  });

  it("imports in a serverless handler using only Web Request/Response and WebCrypto", () => {
    const runtime = join(workspace, "serverless");
    mkdirSync(join(runtime, "node_modules", "@paystage", "ask"), { recursive: true });
    cpSync(packageDir, join(runtime, "node_modules", "@paystage", "ask"), { recursive: true });
    writeFileSync(join(runtime, "package.json"), JSON.stringify({ type: "module" }));
    writeFileSync(
      join(runtime, "handler.mjs"),
      `
import { parseAsk, resolveAsk, verifyMandateForAsk } from "@paystage/ask";
const pair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
const jwk = await crypto.subtle.exportKey("jwk", pair.publicKey);
async function handleFetch(request) {
  if (request.method !== "POST") return new Response("method not allowed", { status: 405 });
  const body = await request.json();
  const ask = parseAsk(body.ask, { now: new Date("2026-12-14T08:52:11.000Z") });
  const decision = body.decision;
  if (decision !== "approve-for-period") {
    const result = await resolveAsk(ask, decision, { now: new Date("2026-12-14T08:52:11.000Z") });
    return Response.json({ decision: result.decision, askId: result.askId });
  }
  const result = await resolveAsk(ask, decision, {
    now: new Date("2026-12-14T08:52:11.000Z"),
    principal: "Northwind Ltd",
    agent: "edge-agent",
    privateKey: pair.privateKey,
    kid: "k-edge",
  });
  const verified = await verifyMandateForAsk(result.mandate, ask, {
    keys: [{ ...jwk, kid: "k-edge", alg: "ES256" }],
    now: new Date("2026-12-14T08:52:11.000Z"),
  });
  return Response.json({ decision: result.decision, verified: verified.ok, serial: result.mandate.serial });
}
export default { fetch: handleFetch };
const ask = {
  askId: "ask_serverless",
  seller: { host: "api.example.com", payee: "0x209693Bc6afc0C5328bA36FaF03C514EF312287C", name: "Example API" },
  resource: "https://api.example.com/v1/price/ETH",
  price: "0.02",
  currency: "USDC",
  cap: "5.00",
  period: "day",
  issuer: "stablecoin",
  as_of: "2026-12-14T08:52:11.000Z",
};
const response = await handleFetch(new Request("https://worker.example/decide", { method: "POST", body: JSON.stringify({ ask, decision: "approve-for-period" }), headers: { "content-type": "application/json" } }));
const result = await response.json();
const deniedResponse = await handleFetch(new Request("https://worker.example/decide", { method: "POST", body: JSON.stringify({ ask, decision: "deny" }), headers: { "content-type": "application/json" } }));
const denied = await deniedResponse.json();
console.log(JSON.stringify({ status: response.status, result, deniedStatus: deniedResponse.status, denied }));
`,
    );
    const out = runNode(["handler.mjs"], runtime).trim().split("\n").at(-1) ?? "";
    const result = JSON.parse(out);
    expect(result).toMatchObject({
      status: 200,
      result: { decision: "approve-for-period", verified: true },
      deniedStatus: 200,
      denied: { decision: "deny", askId: "ask_serverless" },
    });
    expect(result.result.serial).toMatch(/^vch_/);
  });

  it("imports the standalone browser script with no build step and registers the card element", () => {
    const runtime = join(workspace, "browser");
    mkdirSync(runtime, { recursive: true });
    writeFileSync(join(runtime, "package.json"), JSON.stringify({ type: "module" }));
    // Copy the exact single file a script tag would load, outside any node_modules.
    cpSync(join(packageDir, "dist/browser.js"), join(runtime, "browser-card.js"));
    writeFileSync(
      join(runtime, "app.mjs"),
      `
class FakeHtmlElement {
  constructor() { this.shadow = { innerHTML: "", querySelectorAll: () => [] }; this.attrs = {}; }
  attachShadow() { return this.shadow; }
  getAttribute(name) { return this.attrs[name] ?? null; }
  dispatchEvent() { return true; }
}
globalThis.HTMLElement = FakeHtmlElement;
const registry = new Map();
globalThis.customElements = {
  get: (name) => registry.get(name),
  define: (name, ctor) => registry.set(name, ctor),
};
const mod = await import(\`\${new URL("./browser-card.js", import.meta.url).href}?v=1\`);
const El = registry.get("paystage-ask");
const el = new El();
el.ask = {
  askId: "ask_browser_runtime",
  seller: { host: "api.example.com", payee: "0x209693Bc6afc0C5328bA36FaF03C514EF312287C", name: "Example API" },
  resource: "https://api.example.com/v1/price/ETH",
  price: "0.02",
  currency: "USDC",
  cap: "5.00",
  period: "day",
  issuer: { kind: "card" },
  trust: { verifiedPayee: true, denyList: "clear", boardRow: "https://402board.com/seller/0x2096" },
  as_of: "2026-12-14T08:52:11.000Z",
};
await new Promise((resolve) => setTimeout(resolve, 0));
const html = el.shadow.innerHTML;
console.log(JSON.stringify({
  tag: mod.ASK_CARD_TAG,
  registered: typeof El === "function",
  price: html.includes("0.02 USDC"),
  cap: html.includes("Up to 5.00 USDC"),
  board: html.includes("Verified payee") && html.includes("Not on the shipped deny list"),
  cardKind: html.includes("Card-network credential request"),
  noCardInput: !/<input|<textarea|<select/i.test(html),
  buttons: html.includes("Approve once") && html.includes("Approve for 1 day") && html.includes("Deny"),
}));
`,
    );
    const out = runNode(["app.mjs"], runtime).trim().split("\n").at(-1) ?? "";
    const result = JSON.parse(out);
    expect(result).toEqual({
      tag: "paystage-ask",
      registered: true,
      price: true,
      cap: true,
      board: true,
      cardKind: true,
      noCardInput: true,
      buttons: true,
    });
  });
});

describe("npm pack --json compatibility and release npm pin", () => {
  const sample: PackEntry = {
    filename: "paystage-ask-0.1.0.tgz",
    name: PACKAGE_NAME,
    files: [{ path: "dist/index.js" }, { path: "dist/browser.js" }],
  };

  it("reads npm 11's array of pack entries", () => {
    expect(packEntry(JSON.stringify([sample]), PACKAGE_NAME)).toEqual(sample);
  });

  it("reads npm 12's object keyed by package name", () => {
    expect(packEntry(JSON.stringify({ [PACKAGE_NAME]: sample }), PACKAGE_NAME)).toEqual(sample);
  });

  it("rejects empty or unexpected pack output", () => {
    expect(() => packEntry("[]", PACKAGE_NAME)).toThrow(/empty array/);
    expect(() => packEntry("{}", PACKAGE_NAME)).toThrow(/empty object/);
    expect(() => packEntry('"nope"', PACKAGE_NAME)).toThrow(/expected an array or an object/);
  });

  it("pins npm in release.yml instead of npm@latest and packs the tarball under that version", { timeout: 120_000 }, () => {
    const workflow = readFileSync(RELEASE_WORKFLOW, "utf8");
    const pinned = pinnedNpmVersion();
    expect(workflow).not.toMatch(/npm@latest\b/);
    expect(workflow).toContain('npm@${NPM_VERSION}');

    const cacheDir = join(workspace, "npm-cache");
    const pinnedDir = join(workspace, `pack-npm-${pinned}`);
    mkdirSync(pinnedDir, { recursive: true });

    // If the active npm is already the pinned version, use it directly (no network); otherwise
    // resolve the exact pinned npm. Either way the version is asserted before the pack runs.
    const activeVersion = runNpm(["--version"], PACKAGES_ASK, cacheDir).trim();
    const version = activeVersion === pinned
      ? activeVersion
      : runNpm(["exec", "--yes", `--package=npm@${pinned}`, "--", "npm", "--version"], PACKAGES_ASK, cacheDir).trim();
    expect(version).toBe(pinned);

    const packArgs = activeVersion === pinned
      ? ["pack", "--pack-destination", pinnedDir, "--json"]
      : ["exec", "--yes", `--package=npm@${pinned}`, "--", "npm", "pack", "--pack-destination", pinnedDir, "--json"];
    const entry = packEntry(runNpm(packArgs, PACKAGES_ASK, cacheDir));
    const { version: packageVersion } = JSON.parse(readFileSync(join(PACKAGES_ASK, "package.json"), "utf8")) as { version: string };
    const expectedFilename = `${PACKAGE_NAME.replace(/^@/, "").replace("/", "-")}-${packageVersion}.tgz`;
    expect(entry.filename).toBe(expectedFilename);
    expect(existsSync(join(pinnedDir, entry.filename))).toBe(true);
    expect(entry.files.map((file) => file.path)).toEqual(
      expect.arrayContaining(["dist/index.js", "dist/index.d.ts", "dist/browser.js", "README.md", "ask.schema.json"]),
    );
  });
});
