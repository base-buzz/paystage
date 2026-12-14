import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The page imports `server-only` transitively through the Supabase helper. The read path is mocked, so
// the test never opens a socket; `server-only` is stubbed for the same reason the other admin tests do it.
vi.mock("server-only", () => ({}));

const state = vi.hoisted(() => ({ readable: true }));

vi.mock("@/lib/package-calls", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/package-calls")>();
  const packages = await import("@/lib/packages");
  return {
    ...actual,
    readPackageCalls: vi.fn(async () => {
      if (state.readable) return actual.readPackageCalls({ fixture: true });
      return {
        ok: false as const,
        reason: "unreachable" as const,
        view: packages.buildPackageCallView([], { now: new Date("2026-12-14T12:00:00.000Z") }),
      };
    }),
  };
});

import PackagesPage, { metadata } from "@/app/(admin)/admin/packages/page";
import { packagesFixturesEnabled } from "@/lib/package-calls";

async function renderPage(): Promise<string> {
  return renderToStaticMarkup(await PackagesPage());
}

function rowFor(html: string, name: string): string {
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const match = new RegExp(`<tr data-package-row="${escaped}">[\\s\\S]*?</tr>`).exec(html);
  expect(match, `row for ${name}`).not.toBeNull();
  return match![0];
}

describe("/admin/packages", () => {
  beforeEach(() => {
    state.readable = true;
    vi.stubEnv("ADMIN_FIXTURES", "1");
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("renders one row per published package", async () => {
    const html = await renderPage();
    const rows = html.match(/data-package-row="[^"]+"/g) ?? [];
    expect(rows).toHaveLength(20);
    expect(html).toContain('data-package-row="@paystage/mcp"');
    expect(html).toContain('data-package-row="@paystage/channel"');
  });

  it("prints `never` in words for a package that has only our own traffic", async () => {
    const html = await renderPage();
    const preflight = rowFor(html, "@paystage/preflight");
    expect(preflight).toContain('data-earliest-external-call="never"');
    expect(preflight).toContain(">never</strong>");
    expect(preflight).toContain('data-external-calls="0"');
    expect(preflight).not.toContain('data-earliest-external-call="0"');
  });

  it("renders the same rows as cards, so a narrow viewport does not hide a column", async () => {
    const html = await renderPage();
    const cards = html.match(/data-package-card="[^"]+"/g) ?? [];
    expect(cards).toHaveLength(20);
    expect(html).toContain('data-package-card="@paystage/preflight"');
    const preflight = /<article[^>]*data-package-card="@paystage\/preflight">[\s\S]*?<\/article>/.exec(html);
    expect(preflight).not.toBeNull();
    expect(preflight![0]).toContain('data-earliest-external-call="never"');
    expect(preflight![0]).toContain("External calls 7d");
    expect(preflight![0]).toContain("npm installs 7d");
  });

  it("prints the earliest date and the measured columns for a package with an external call", async () => {
    const html = await renderPage();
    const mcp = rowFor(html, "@paystage/mcp");
    expect(mcp).toContain('data-external-calls="2"');
    expect(mcp).toContain('data-external-payers="1"');
    expect(mcp).toMatch(/data-earliest-external-call="\d{4}-\d{2}-\d{2}"/);
    expect(mcp).not.toContain("never");
    expect(mcp).toContain("0.8.19 × 2");
    expect(mcp).toContain("amount 1.00 USDC exceeds max_amount 0.05 USDC × 1");
    expect(mcp).toContain("2,249");
    expect(mcp).toContain("includes our CI");
    expect(mcp).toContain("1,059 above");
  });

  it("reports the window totals from the same rows it renders", async () => {
    const html = await renderPage();
    // Fixture rows in the 7d window: 6 attributed calls, 3 of them external (the fourth external row
    // is 30 days old and must move "earliest", not the 7d count).
    expect(html).toContain("6 attributed calls in 7d");
    expect(html).toContain("3 external");
    expect(html).not.toContain("4 external");
  });

  it("gives every published package a measured npm fixture number, not 'not in the published set'", async () => {
    const html = await renderPage();
    const channel = rowFor(html, "@paystage/channel");
    expect(channel).toContain("1,190");
    expect(channel).toContain("0 above floor");
    expect(html).not.toContain("not in the published set");
  });

  it("keeps a pre-window call as the earliest date even when the 7d count is zero", async () => {
    const html = await renderPage();
    const velocity = rowFor(html, "@paystage/velocity");
    expect(velocity).toContain('data-external-calls="0"');
    expect(velocity).toMatch(/data-earliest-external-call="\d{4}-\d{2}-\d{2}"/);
    expect(velocity).not.toContain("never");
    // A date beside "0 calls" reads as a contradiction unless the page says the call predates the window.
    expect(velocity).toContain("before this 7-day window");
  });

  it("says unknown, never a count, when the events table could not be read", async () => {
    state.readable = false;
    const html = await renderPage();
    expect(html).toContain('data-packages-unreadable="unreachable"');
    expect(html).toContain("This is a failed read, not a quiet week");
    expect(html).toContain(">unknown</strong>");
    // A failed read must not print `never` for any package.
    expect(html).not.toContain('data-earliest-external-call="never"');
  });

  it("carries noindex metadata", () => {
    expect(metadata.robots).toMatchObject({ index: false, follow: false, nocache: true });
  });

  it("refuses fixture mode in production, even when ADMIN_FIXTURES=1", () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("ADMIN_FIXTURES", "1");
    expect(packagesFixturesEnabled()).toBe(false);
  });
});
