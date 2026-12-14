import { afterEach, describe, expect, it, vi } from "vitest";
import { createMcpHandler } from "@modelcontextprotocol/server";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { resolveRpcUrl } from "@paystage/auth-watch";
import { createServer } from "../src/server.js";

/**
 * **#984 — what the MCP server reads, proved rather than promised.**
 *
 * The security page now states the stdio server's host access (environment, files,
 * network) and what it never reads. Every statement there cites a test; this file is
 * that test for the stdio half, plus source-shape assertions for the hosted Worker,
 * where a filesystem does not exist to read.
 *
 * These are intentionally source scans as well as behaviour: the failure mode this row
 * exists to stop is a *new* read appearing in a file everyone already reviewed. A scan
 * fails on that; a behaviour test only fails once someone calls the new path.
 */

afterEach(() => vi.unstubAllGlobals());

const HERE = dirname(fileURLToPath(import.meta.url));
const MCP = resolve(HERE, "..");

/** The files the `mcp` / `paystage-mcp` process loads. Sibling CLIs are separate bins. */
const SERVER_PATH = [
  "src/cli.ts",
  "src/server.ts",
  "src/tools.ts",
  "src/verify.ts",
  "src/index.ts",
] as const;

function source(file: string): string {
  return readFileSync(resolve(MCP, file), "utf8");
}

function serverSource(): string {
  return SERVER_PATH.map(source).join("\n");
}

async function initialize(): Promise<Record<string, unknown>> {
  const handler = createMcpHandler(() => createServer());
  const res = await handler.fetch(
    new Request("http://localhost/mcp", {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "initialize",
        params: {
          protocolVersion: "2025-06-18",
          capabilities: {},
          clientInfo: { name: "host-access-test", version: "1.0.0" },
        },
      }),
    }),
  );
  const text = await res.text();
  const frame = text
    .split("\n")
    .map((line) => line.trim())
    .find((line) => line.startsWith("data: "));
  if (!frame) throw new Error(`no SSE data frame in initialize response: ${text.slice(0, 200)}`);
  const body = JSON.parse(frame.slice("data: ".length)) as { result?: Record<string, unknown> };
  return body.result ?? {};
}

async function callTool(name: string, args: unknown): Promise<{ isError: boolean; text: string }> {
  const handler = createMcpHandler(() => createServer());
  const res = await handler.fetch(
    new Request("http://localhost/mcp", {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/call", params: { name, arguments: args } }),
    }),
  );
  const text = await res.text();
  const frame = text
    .split("\n")
    .map((line) => line.trim())
    .find((line) => line.startsWith("data: "));
  if (!frame) throw new Error(`no SSE data frame for ${name}: ${text.slice(0, 200)}`);
  const body = JSON.parse(frame.slice("data: ".length)) as {
    result?: { content?: Array<{ text?: string }>; isError?: boolean };
  };
  return { isError: Boolean(body.result?.isError), text: body.result?.content?.[0]?.text ?? "" };
}

describe("MCP server host access (#984)", () => {
  it("reads only PAYSTAGE_POLICY_PATH from the environment", () => {
    const code = serverSource();
    const names = [...code.matchAll(/process\.env\.([A-Z_][A-Z0-9_]*)/g)].map((match) => match[1]);
    expect([...new Set(names)]).toEqual(["PAYSTAGE_POLICY_PATH"]);
    // A computed lookup is how an unlisted name gets read without appearing above.
    expect(code).not.toMatch(/process\.env\[/);
    // The variable is optional: unset falls back to the working directory's policy.json.
    expect(source("src/server.ts")).toContain('process.env.PAYSTAGE_POLICY_PATH ?? "./policy.json"');
  });

  it("reads only PAYSTAGE_RPC_URL for the auth tools, and a blank value falls back to the public RPC", () => {
    // The MCP package does not hard-code a second RPC env name: the resolver has one.
    expect(resolveRpcUrl("eip155:8453", {} as NodeJS.ProcessEnv)).toBe("https://mainnet.base.org");
    expect(resolveRpcUrl("eip155:84532", {} as NodeJS.ProcessEnv)).toBe("https://sepolia.base.org");
    expect(resolveRpcUrl("eip155:8453", { PAYSTAGE_RPC_URL: "   " } as NodeJS.ProcessEnv)).toBe(
      "https://mainnet.base.org",
    );
    expect(
      resolveRpcUrl("eip155:8453", { PAYSTAGE_RPC_URL: "https://rpc.example" } as NodeJS.ProcessEnv),
    ).toBe("https://rpc.example");
    expect(source("src/tools.ts")).toContain("args.rpc_url ?? resolveRpcUrl(network)");
  });

  it("reads no file except the policy it is given", () => {
    for (const file of SERVER_PATH) {
      expect(source(file), `${file} imports a filesystem module the server path should not have`).not.toMatch(
        /from "node:fs(?:\/promises)?"/,
      );
    }
    const server = source("src/server.ts");
    expect(server).toContain('from "@paystage/policy"');
    expect(server).toContain("await loadPolicy(path)");
    // The only read in the loader is the path it was handed; no directory walk, no discovery.
    const loader = readFileSync(resolve(MCP, "../policy/src/load.ts"), "utf8");
    expect(loader).toContain('readFile(path, "utf8")');
    expect(loader).not.toMatch(/readdir|stat\(|access\(|readFileSync/);
  });

  it("reports its version from the package's own package.json", async () => {
    const version = (JSON.parse(readFileSync(resolve(MCP, "package.json"), "utf8")) as { version: string })
      .version;
    const result = await initialize();
    const serverInfo = result.serverInfo as { name?: string; version?: string } | undefined;
    expect(serverInfo?.name).toBe("paystage");
    expect(serverInfo?.version).toBe(version);
  });

  it("reads no home directory, credential file, or process list", () => {
    const code = serverSource();
    const banned: Array<[string, RegExp]> = [
      ["home directory", /\bos\.homedir\(|\bhomedir\b/],
      ["temp directory", /\bos\.tmpdir\(|\btmpdir\b/],
      ["user account record", /\bos\.userInfo\(/],
      ["/proc", /["'`]\/proc\b/],
      ["/etc", /["'`]\/etc\b/],
      ["a shell credential file", /\.ssh\b|\.aws\b|\.npmrc\b/],
      ["the process list", /\bpsList\b|\bprocessList\b|\btasklist\b/],
    ];
    for (const [label, pattern] of banned) {
      expect(pattern.test(code), `the MCP server path reads ${label}`).toBe(false);
    }
  });

  it("has no signing path and reads no private key", () => {
    const code = serverSource();
    for (const pattern of [
      /\bprivateKey\b/,
      /\bPRIVATE_KEY\b/,
      /\bmnemonic\b/i,
      /\bsignTransaction\b/,
      /\bsendTransaction\b/,
      /\bsignTypedData\b/,
      /\bwalletClient\b/,
      /\beth_sign\b/,
    ]) {
      expect(pattern.test(code), `the MCP server path contains signing/key material: ${pattern}`).toBe(false);
    }
  });

  it("spawns no subprocess and writes no files", () => {
    const code = serverSource();
    for (const pattern of [
      /from "node:child_process"/,
      /\bexecSync\(/,
      /\bexec\(/,
      /\bspawnSync\(/,
      /\bspawn\(/,
      /\bwriteFileSync\(/,
      /\bwriteFile\(/,
      /\bappendFile\(/,
      /\bmkdir\(/,
      /\bunlink\(/,
      /\bcreateWriteStream\(/,
    ]) {
      expect(pattern.test(code), `the MCP server path can spawn or write: ${pattern}`).toBe(false);
    }
  });

  it("sends only eth_call to the RPC, never a write method", () => {
    const scan = readFileSync(resolve(MCP, "../auth-watch/src/scan.ts"), "utf8");
    const methods = [...scan.matchAll(/rpc\.request\("([a-z_]+)"/g)].map((match) => match[1]);
    expect(methods.length).toBeGreaterThan(0);
    expect([...new Set(methods)]).toEqual(["eth_call"]);
  });

  it("speaks JSON-RPC over stdin/stdout and opens no listening port", () => {
    const server = source("src/server.ts");
    expect(server).toContain("new StdioServerTransport()");
    const code = serverSource();
    for (const pattern of [/from "node:http"/, /from "node:net"/, /\.listen\(/, /\bexpress\b/]) {
      expect(pattern.test(code), `the MCP server path opens a listener: ${pattern}`).toBe(false);
    }
  });

  it("fetches Hyperliquid only when no snapshot is supplied", async () => {
    const snapshot = JSON.parse(
      readFileSync(resolve(MCP, "../trade-preflight/tests/fixtures/xyz-meta.json"), "utf8"),
    ) as { meta: unknown; assetCtxs: unknown };
    const proposal = { dex: "xyz", asset: "xyz:TSLA", side: "buy", size: "1", leverage: 1 };
    const policy = {
      version: 1,
      allowed_dexes: ["xyz"],
      allowed_assets: ["xyz:TSLA"],
      max_notional_usdc: "10000",
      max_leverage: 10,
      max_abs_funding: "0.0001",
      require_review_above_notional_usdc: "5000",
      unknown_asset: "do_not_trade",
    };

    const seen: string[] = [];
    vi.stubGlobal("fetch", async (input: RequestInfo | URL) => {
      seen.push(String(input));
      return new Response(JSON.stringify([snapshot.meta, snapshot.assetCtxs]), { status: 200 });
    });

    const withSnapshot = await callTool("evaluate_hip3_trade", {
      proposal,
      policy,
      snapshot: { dex: "xyz", ...snapshot },
    });
    expect(withSnapshot.isError).toBe(false);
    expect(seen, "a supplied snapshot must keep the network out of the decision").toEqual([]);

    const withoutSnapshot = await callTool("evaluate_hip3_trade", { proposal, policy });
    expect(withoutSnapshot.isError).toBe(false);
    expect(seen).toEqual(["https://api.hyperliquid.xyz/info"]);
  });

  it("contains exactly two outbound URLs in its own code", () => {
    // A third literal URL is a new destination and needs a security-page row before it ships.
    const urls = [...new Set([...serverSource().matchAll(/https:\/\/[^\s"'`)]+/g)].map((match) => match[0]))]
      .sort();
    expect(urls).toEqual([
      "https://api.paystage.xyz/v1/public/receipt-key.json",
      "https://sepolia.api.paystage.xyz/faucet",
    ]);
  });
});

describe("hosted MCP surface host access (#984)", () => {
  const hosted = readFileSync(resolve(MCP, "../../apps/hosted/src/mcp.ts"), "utf8");

  it("has no filesystem and refuses policy_path", () => {
    expect(hosted).not.toMatch(/from "node:fs(?:\/promises)?"/);
    expect(hosted).toContain("policy is required on the hosted endpoint");
    expect(hosted).toContain("`policy_path` only works in the stdio package");
  });

  it("takes the receipt key from RECEIPT_SIGNING_KEY_PKCS8 instead of fetching it", () => {
    expect(hosted).toContain("RECEIPT_SIGNING_KEY_PKCS8");
    expect(hosted).toContain("resolveReceiptKey");
  });

  it("reads only the Worker bindings, and falls back to process.env for the provenance key", () => {
    const names = [...hosted.matchAll(/\benv\.([A-Z_][A-Z0-9_]*)/g)].map((match) => match[1]);
    expect([...new Set(names)].sort()).toEqual(["SUPABASE_SERVICE_ROLE_KEY", "SUPABASE_URL"]);
    // The receipt key is read through a narrowed cast, not `env.NAME`, so it is asserted separately.
    expect(hosted).toContain("RECEIPT_SIGNING_KEY_PKCS8");
    // One fallback exists on purpose (#431): when the binding is absent, the HMAC key can come
    // from process.env because the Worker runs `nodejs_compat_populate_process_env`.
    const telemetry = readFileSync(resolve(MCP, "../../apps/hosted/src/telemetry.ts"), "utf8");
    expect(telemetry).toContain("process.env.PAYSTAGE_PROVENANCE_KEY");
  });

  it("writes one telemetry event per tool call to Supabase", () => {
    expect(hosted).toContain("await recordEvent(");
    expect(hosted).toContain("SUPABASE_URL: env.SUPABASE_URL");
    expect(hosted).toContain("SUPABASE_SERVICE_ROLE_KEY: env.SUPABASE_SERVICE_ROLE_KEY");
  });
});
