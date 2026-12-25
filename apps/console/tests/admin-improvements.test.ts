import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const store = vi.hoisted(() => ({ selectRowsStrict: vi.fn() }));
vi.mock("@/lib/supabase", () => ({ selectRowsStrict: store.selectRowsStrict }));

import ImprovementsPage from "@/app/(admin)/improvements/page";

/**
 * `/improvements` — the loop RSI milestone programme on the admin. The page renders the read-only mirror
 * (`public.admin_improvements`) and must name every state it cannot read; it never invents a status.
 */
const ROWS = [
  { slug: "M0", phase: "0", title: "Lock the plugin surface", short: "lock plugin_manager/HMR", status: "done", target: "lanes cannot install plugins", metric: "bin/check-plugin-lock.mjs exit 0", order_no: 0, updated_at: "2026-12-24T07:40:00Z" },
  { slug: "M1", phase: "0", title: "Price coverage", short: "price coverage", status: "todo", target: ">=95% priced", metric: "86% unpriced", order_no: 1, updated_at: "2026-12-24T07:00:00Z" },
];

beforeEach(() => {
  store.selectRowsStrict.mockReset();
});

async function render(): Promise<string> {
  return renderToStaticMarkup(await ImprovementsPage());
}

describe("the improvements page", () => {
  it("renders each milestone with its state, done-means and measure", async () => {
    store.selectRowsStrict.mockResolvedValue({ ok: true, rows: ROWS });
    const html = await render();
    expect(html).toContain("1 of 2 done");
    expect(html).toContain("next M1 — price coverage");
    expect(html).toContain('data-improvement="M0"');
    expect(html).toContain('data-status="done"');
    expect(html).toContain("lanes cannot install plugins");
    expect(html).toContain("bin/check-plugin-lock.mjs exit 0");
  });

  it("names an unconfigured or missing-key deployment instead of showing an empty table", async () => {
    store.selectRowsStrict.mockResolvedValue({ ok: false, reason: "no_service_key" });
    const html = await render();
    expect(html).toContain("Not loaded: SUPABASE_SERVICE_ROLE_KEY is not set");
    expect(html).not.toContain("admin-table");
  });

  it("names a forbidden read and where the table comes from", async () => {
    store.selectRowsStrict.mockResolvedValue({ ok: false, reason: "forbidden", status: 403 });
    const html = await render();
    expect(html).toContain("refused the read (HTTP 403)");
    expect(html).toContain("admin-improvements.sql");
  });

  it("distinguishes an empty mirror from a failed read", async () => {
    store.selectRowsStrict.mockResolvedValue({ ok: true, rows: [] });
    const html = await render();
    expect(html).toContain("mirror is empty");
  });
});
