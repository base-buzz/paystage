import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import McpPage, { metadata } from "@/app/mcp-manifest/page";
import manifest from "@/lib/mcp-manifest.generated.json";

/**
 * `/mcp` — the page is a rendering of `packages/mcp`, and these tests assert that against the
 * package files rather than against the generated JSON alone.
 *
 * The defect this guards is a typed figure: the site said "nine MCP tools" while the server
 * registered ten, twice, in different files. So the test reads the package's own `TOOL_NAMES` and
 * version, and fails the page when it renders a different count, a different version, or a tool list
 * that is not the registered one.
 */
const REPO = resolve(fileURLToPath(new URL("../../..", import.meta.url)));

function toolNames(exportName: string): string[] {
  const source = readFileSync(join(REPO, "packages/mcp/src/tools.ts"), "utf8");
  const start = source.indexOf(`export const ${exportName}`);
  const open = source.indexOf("[", start);
  const close = source.indexOf("]", open);
  return [...source.slice(open, close).matchAll(/"([^"]+)"/g)].map((match) => match[1]);
}

const pkg = JSON.parse(readFileSync(join(REPO, "packages/mcp/package.json"), "utf8")) as { name: string; version: string };
const install = JSON.parse(readFileSync(join(REPO, "packages/mcp/install.json"), "utf8")) as {
  npx: string;
  bin: string;
  package: string;
  version: string;
};
const TOOLS = toolNames("TOOL_NAMES");
const CURATED = toolNames("CURATED_TOOL_NAMES");

function text(html: string): string {
  return html.replace(/<[^>]+>/g, " ").replace(/&quot;/g, '"').replace(/&#x27;/g, "'").replace(/&amp;/g, "&");
}

describe("the /mcp page renders the package's manifest", () => {
  const html = renderToStaticMarkup(McpPage());

  it("states the package name and version the package declares", () => {
    expect(html).toContain(`data-mcp-package="${pkg.name}"`);
    expect(html).toContain(`data-mcp-version="${pkg.version}"`);
  });

  it("renders the tool count as the length of TOOL_NAMES", () => {
    expect(html).toContain(`data-mcp-tool-count="${TOOLS.length}"`);
    expect(text(html)).toContain(`${TOOLS.length}`);
    expect(TOOLS.length).toBeGreaterThan(0);
  });

  it("names every registered tool, and no tool the server does not register", () => {
    const rendered = [...html.matchAll(/data-mcp-tool="([^"]+)"/g)].map((match) => match[1]);
    expect(rendered).toEqual(TOOLS);
    for (const name of TOOLS) expect(html).toContain(`>${name}<`);
  });

  it("renders the canonical install command, not a retyped one", () => {
    expect(html).toContain(`data-mcp-install="${install.npx}"`);
    expect(install.package).toBe(pkg.name);
    expect(install.version).toBe(pkg.version);
    expect(install.npx).toContain(install.bin);
  });

  it("renders the hosted endpoints derived from apps/hosted/src/mcp.ts", () => {
    expect(html).toContain(`data-mcp-hosted-url="${manifest.hosted.url}"`);
    expect(html).toContain(`data-mcp-curated-url="${manifest.hosted.curatedUrl}"`);
    expect(manifest.hosted.url.endsWith("/mcp")).toBe(true);
  });

  it("keeps the page copy honest about the check that runs behind it", () => {
    const body = text(html);
    expect(body).toContain("check-mcp-manifest-parity.mjs");
    expect(body).toContain("cannot check");
  });

  it("has a title and canonical URL for a public page", () => {
    expect(String(metadata.title)).toContain("MCP server");
    expect(metadata.alternates?.canonical).toBe("https://paystage.xyz/mcp-manifest");
  });
});

describe("the generated manifest is the package, and nothing is typed", () => {
  it("matches the package version, tool names and curated subset", () => {
    expect(manifest.name).toBe(pkg.name);
    expect(manifest.version).toBe(pkg.version);
    expect(manifest.tools).toEqual(TOOLS);
    expect(manifest.curatedTools).toEqual(CURATED);
    expect(manifest.toolCount).toBe(manifest.tools.length);
  });

  it("is current — a stale generated file is the same defect as a typed number", () => {
    // The generator writes this file from the same three sources; a change to packages/mcp that
    // does not re-run `node apps/console/scripts/emit-mcp-manifest.mjs` must fail here.
    expect(manifest.install.npx).toBe(install.npx);
    expect(manifest.install.bin).toBe(install.bin);
    expect(manifest.install.bins).toEqual(Object.keys(JSON.parse(readFileSync(join(REPO, "packages/mcp/package.json"), "utf8")).bin ?? {}));
  });

  it("does not type the version or the tool count into the page source", () => {
    const source = readFileSync(join(REPO, "apps/console/src/app/mcp-manifest/page.tsx"), "utf8");
    expect(source).not.toContain(pkg.version);
    expect(source).not.toMatch(new RegExp(`\\b${TOOLS.length}\\b`));
  });
});
