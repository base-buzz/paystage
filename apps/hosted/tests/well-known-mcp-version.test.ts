import { copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import mcpPkg from "../../../packages/mcp/package.json";
import { TOOL_NAMES } from "@paystage/mcp/tools";
import {
  MCP_SERVER_CARD_PATH,
  MCP_UNVERSIONED_CACHE_CONTROL,
  MCP_UNVERSIONED_PATH,
  MCP_VERSION,
  MCP_VERSIONED_CACHE_CONTROL,
  MCP_VERSIONED_PATH,
  createWellKnownMcpRoutes,
  mcpManifest,
  mcpServerCard,
  mcpVersionedPath,
} from "../src/routes/well-known-mcp.js";

const tempDirs: string[] = [];

afterEach(() => {
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe("versioned MCP manifest", () => {
  it("derives the current URL from packages/mcp/package.json", () => {
    expect(MCP_VERSION).toBe(mcpPkg.version);
    expect(MCP_VERSIONED_PATH).toBe(`/.well-known/mcp/v${mcpPkg.version}.json`);
    // The version is a segment of the path, so a client can pin it.
    expect(MCP_VERSIONED_PATH).toMatch(/^\/\.well-known\/mcp\/v\d+\.\d+\.\d+\.json$/);
  });

  it("serves the manifest at the versioned URL with an immutable cache", async () => {
    const res = await createWellKnownMcpRoutes().request(MCP_VERSIONED_PATH);

    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe(MCP_VERSIONED_CACHE_CONTROL);
    expect(res.headers.get("cache-control")).toBe("public, max-age=31536000, immutable");
    expect(res.headers.get("access-control-allow-origin")).toBe("*");
    expect(res.headers.get("content-type")).toContain("application/json");

    const body = (await res.json()) as ReturnType<typeof mcpManifest>;
    expect(body.version).toBe(mcpPkg.version);
    expect(body.name).toBe("io.github.base-buzz/x402-payment-safety");
    // Every field the unversioned card carried is still present.
    expect(body.$schema).toContain("mcp-server-card");
    expect(body.title.length).toBeGreaterThan(0);
    expect(body.description.length).toBeGreaterThan(0);
    // The count in the prose is derived, so the card cannot say "Nine" while the endpoint serves ten.
    expect(body.description).toContain(`${TOOL_NAMES.length} MCP tools`);
    expect(body.websiteUrl).toBe("https://paystage.xyz");
    expect(body.repository).toEqual({ url: "https://github.com/base-buzz/paystage", source: "github" });
    expect(body.capabilities).toEqual({ tools: { listChanged: false } });
    expect(body.keywords).toContain("x402");
    expect(body.documentation).toBe("https://paystage.xyz/llms.txt");
    expect(body.limits).toContain("LIMITS.md");

    const transports = body.transports as Array<{
      type: string;
      url?: string;
      package?: { registryType: string; identifier: string; version: string };
    }>;
    const http = transports.find((transport) => transport.type === "streamable-http");
    expect(http?.url).toBe("https://api.paystage.xyz/mcp");

    // #1260: the registry-shaped field a crawler reads, naming the same hosted endpoint.
    expect(body.remotes).toContainEqual({ type: "streamable-http", url: "https://api.paystage.xyz/mcp" });

    const stdio = transports.find((transport) => transport.type === "stdio");
    // The package name and version an aggregator would install come from the package itself.
    expect(stdio?.package).toEqual({
      registryType: "npm",
      identifier: mcpPkg.name,
      version: mcpPkg.version,
    });
  });

  it("fails if the retired hand-typed 'Nine MCP tools' count comes back (#1020)", async () => {
    const routes = createWellKnownMcpRoutes();
    const versioned = (await (await routes.request(MCP_VERSIONED_PATH)).json()) as ReturnType<typeof mcpManifest>;
    const serverCard = (await (await routes.request(MCP_SERVER_CARD_PATH)).json()) as ReturnType<typeof mcpServerCard>;

    // The literal api.paystage.xyz served while /mcp had ten tools (#1020). Both crawler cards are
    // checked as serialised JSON, so a typed word anywhere in either card fails, not only in `description`.
    for (const card of [versioned, serverCard]) {
      expect(JSON.stringify(card)).not.toMatch(/\bnine\b/i);
      expect(card.description).toContain(`${TOOL_NAMES.length} MCP tools`);
      expect(Number(/(\d+) MCP tools/.exec(card.description)?.[1])).toBe(TOOL_NAMES.length);
    }
  });

  it("serves the canonical path at 200 in one read, with the same body as the pinned URL (#1857)", async () => {
    const routes = createWellKnownMcpRoutes();
    const res = await routes.request(MCP_UNVERSIONED_PATH);

    expect(res.status).toBe(200);
    expect(res.headers.get("location")).toBeNull();
    expect(res.headers.get("cache-control")).toBe(MCP_UNVERSIONED_CACHE_CONTROL);
    expect(res.headers.get("access-control-allow-origin")).toBe("*");
    expect(res.headers.get("content-type")).toContain("application/json");

    // One request, one card: no 308 for a client to follow (or to fail to follow).
    const card = (await res.json()) as ReturnType<typeof mcpManifest>;
    expect(card).toEqual(mcpManifest(mcpPkg.version));
    expect(card).toEqual(await (await routes.request(MCP_VERSIONED_PATH)).json());
  });

  it("moves both card URLs when a temp copy of package.json is bumped (negative proof)", async () => {
    const dir = mkdtempSync(join(tmpdir(), "paystage-mcp-version-"));
    tempDirs.push(dir);
    const copy = join(dir, "package.json");
    copyFileSync(new URL("../../../packages/mcp/package.json", import.meta.url), copy);

    const bumped = "9.8.7";
    const bumpedPkg = { ...(JSON.parse(readFileSync(copy, "utf8")) as Record<string, unknown>), version: bumped };
    writeFileSync(copy, `${JSON.stringify(bumpedPkg, null, 2)}\n`);

    const bumpedVersion = (JSON.parse(readFileSync(copy, "utf8")) as { version: string }).version;
    expect(bumpedVersion).not.toBe(mcpPkg.version);

    const routes = createWellKnownMcpRoutes({ version: bumpedVersion });

    // The pinned URL moved, so it was derived from the version, not from a typed literal.
    expect(mcpVersionedPath(bumpedVersion)).toBe("/.well-known/mcp/v9.8.7.json");
    expect(mcpVersionedPath(bumpedVersion)).not.toBe(MCP_VERSIONED_PATH);

    const canonical = await routes.request(MCP_UNVERSIONED_PATH);
    expect(canonical.status).toBe(200);
    expect(((await canonical.json()) as { version: string }).version).toBe(bumped);

    const bumpedRes = await routes.request(mcpVersionedPath(bumpedVersion));
    expect(bumpedRes.status).toBe(200);
    expect(((await bumpedRes.json()) as { version: string }).version).toBe(bumped);

    // The previous versioned path is not served by a build carrying the new version.
    expect((await routes.request(MCP_VERSIONED_PATH)).status).toBe(404);
  });
});
