import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import { SiteHeader } from "@/components/SiteHeader";
import { HOST_MAP, navForProperty, propertyForHost } from "@/lib/properties";
// @ts-expect-error — the guard is a plain Node ESM script; vitest imports it for its pure evaluator.
import { evaluatePage, loadRegistry } from "../scripts/check-property-nav.mjs";

vi.mock("next/navigation", () => ({ usePathname: () => "/" }));
vi.mock("next/link", async () => {
  const React = await import("react");
  return {
    default: ({ href, children, ...props }: { href: string; children?: React.ReactNode }) =>
      React.createElement("a", { href, ...props }, children),
  };
});

const CONSOLE = join(import.meta.dirname, "..");
const APP = join(CONSOLE, "src", "app");
const REGISTRY = loadRegistry();

function renderHeader(property: "paystage" | "mint402" | null): string {
  return renderToStaticMarkup(createElement(SiteHeader, { property }));
}

describe("the shared nav is an explicit host opt-in (#1259)", () => {
  it("renders a header only for hosts that opt in, and the map is default-deny", () => {
    expect(propertyForHost("paystage.xyz")).toBe("paystage");
    expect(propertyForHost("mint402.xyz")).toBe("mint402");
    expect(propertyForHost("www.paystage.xyz")).toBe("paystage");
    expect(propertyForHost("www.mint402.xyz")).toBe("mint402");

    for (const host of [
      "402board.com",
      "402board.xyz",
      "the402pump.fun",
      "admin.paystage.xyz",
      "sift402.com",
      "intel402.xyz",
      "third-property.example",
      "localhost",
    ]) {
      expect(propertyForHost(host), host).toBeNull();
    }
    for (const [host, entry] of Object.entries(HOST_MAP)) {
      expect(typeof entry.sharedNav, host).toBe("boolean");
    }
    expect(renderHeader(null)).toBe("");
  });

  it("mint402's nav names its own four surfaces and the one PayStage attribution link", () => {
    const config = navForProperty("mint402");
    expect(config.brand).toEqual({ label: "mint402", href: "/" });
    expect(config.nav).toEqual([
      { href: "/#how", label: "How to mint" },
      { href: "/#pricing", label: "What it costs" },
      { href: "/operators", label: "Minted list" },
      { href: "/console", label: "Console" },
    ]);
    expect(config.attribution).toEqual({
      label: "PayStage",
      href: "https://paystage.xyz/",
      marker: "paystage",
    });
    // Four links and a brand: no ⋯ menu on mint402. The shared nav wraps under 720px instead of hiding behind a menu.
    expect(config.menu).toBe(false);
    expect(config.wallet).toBe(false);
    expect(readFileSync(join(APP, "globals.css"), "utf8")).toContain('data-property="mint402"');

    // Every internal nav destination has a real route or a real anchor on the mint page.
    const mintSource =
      readFileSync(join(APP, "mint", "page.tsx"), "utf8") +
      readFileSync(join(APP, "mint", "FirstMint.tsx"), "utf8") +
      readFileSync(join(APP, "mint", "MintWizard.tsx"), "utf8");
    for (const item of config.nav) {
      const [path, hash] = item.href.split("#");
      if (path !== "/" && path !== "") {
        expect(existsSync(join(APP, path.slice(1), "page.tsx")), item.href).toBe(true);
      }
      if (hash) expect(mintSource, item.href).toContain(`id="${hash}"`);
    }
  });

  it("renders mint402's brand, four links and one cross-host attribution link, and the guard passes it", () => {
    const html = renderHeader("mint402");
    expect(html).toContain('aria-label="mint402"');
    expect(html).not.toContain('aria-haspopup="menu"');
    expect(html).toContain('data-attribution="paystage"');
    for (const label of ["How to mint", "What it costs", "Minted list", "Console", "PayStage"]) {
      expect(html).toContain(label);
    }

    const result = evaluatePage({ registry: REGISTRY, host: "mint402.xyz", status: 200, html });
    expect(result.problems).toEqual([]);
    expect(result.headerLinks).toBe(6); // brand + four surfaces + attribution
    expect(result.crossHostLinks).toBe(1);
    expect(result.attestedLinks).toEqual(["https://paystage.xyz/"]);
  });

  it("renders PayStage's own header with Status and without a cross-host link", () => {
    const html = renderHeader("paystage");
    expect(html).toContain("How it works");
    expect(html).toContain("Status");
    expect(html).toContain("Console");
    const result = evaluatePage({ registry: REGISTRY, host: "paystage.xyz", status: 200, html });
    expect(result.problems).toEqual([]);
    expect(result.crossHostLinks).toBe(0);
  });
});

describe("the nav guard fails before it is trusted", () => {
  const PREFIX_MINT402 = `<header class="site-header" data-scrolled="false">
    <div class="site-header-inner">
      <a class="site-brand" href="/" aria-label="mint402">mint402</a>
      <nav class="site-nav" aria-label="Primary">
        <a href="https://paystage.xyz/#how">How it works</a>
        <a href="https://paystage.xyz/#why">Why now</a>
        <a href="https://paystage.xyz/#agents">For agents</a>
        <a href="https://paystage.xyz/lists">Lists</a>
        <a href="https://paystage.xyz/glossary">Glossary</a>
        <a href="https://paystage.xyz/console">Console</a>
        <a href="https://paystage.xyz/verify">Verify</a>
      </nav>
    </div>
  </header>`;

  it("trips on the pre-fix mint402 page: 7 of 7 nav links cross-host", () => {
    const result = evaluatePage({ registry: REGISTRY, host: "mint402.xyz", status: 200, html: PREFIX_MINT402 });
    expect(result.crossHostLinks).toBe(7);
    expect(result.attestedLinks).toEqual([]);
    expect(result.problems).toHaveLength(7);
    expect(result.problems[0]).toContain("https://paystage.xyz/#how");
  });

  it("rejects a host that renders the shared nav without opting in", () => {
    const result = evaluatePage({ registry: REGISTRY, host: "402board.com", status: 200, html: PREFIX_MINT402 });
    expect(result.problems).toEqual([
      "402board.com: rendered the shared nav without opting in (HTTP 200)",
    ]);
  });

  it("rejects a cross-host link that is not the attested attribution", () => {
    const html = `<header class="site-header"><nav class="site-nav">
      <a href="https://example.com/data">Data</a>
    </nav></header>`;
    const result = evaluatePage({ registry: REGISTRY, host: "mint402.xyz", status: 200, html });
    expect(result.problems).toHaveLength(1);
    expect(result.problems[0]).toContain("https://example.com/data");
  });

  it("requires the attribution marker and label, and catches a cross-host nav on a nav destination page", () => {
    const unmarked = `<header class="site-header"><nav class="site-nav">
      <a href="https://paystage.xyz/">PayStage</a>
    </nav></header>`;
    expect(evaluatePage({ registry: REGISTRY, host: "mint402.xyz", status: 200, html: unmarked }).problems).toHaveLength(1);

    const page = `<header class="site-header"><a class="site-brand" href="/">mint402</a></header>
      <nav class="console-links"><a href="https://paystage.xyz/status">Status</a></nav>`;
    expect(evaluatePage({ registry: REGISTRY, host: "mint402.xyz", status: 200, html: page, scope: "shared" }).problems).toEqual([]);
    const all = evaluatePage({ registry: REGISTRY, host: "mint402.xyz", status: 200, html: page, scope: "all" });
    expect(all.problems).toHaveLength(1);
    expect(all.problems[0]).toContain("https://paystage.xyz/status");
  });
});
