import { describe, expect, it } from "vitest";
import { createPassArtifactSource } from "../src/pass-artifacts.js";

const URL = "https://project.supabase.test";
const KEY = "service-role-key-for-test";
const MANDATE = "vch_0123456789abcdefghij_KL";
const NOW = new Date("2026-12-15T12:00:00.000Z");

function passRow(overrides: Record<string, unknown> = {}) {
  return {
    id: "pass-1",
    max_per_call_usdc: "0.50",
    max_per_day_usdc: "5.00",
    max_total_usdc: null,
    expires_at: "2027-01-01T00:00:00.000Z",
    payees: ["0x" + "a".repeat(40)],
    allowed_networks: ["eip155:8453"],
    mandate_serial: "no-mandate",
    revoked_at: null,
    ...overrides,
  };
}

function sourceWith(rows: {
  pass: Record<string, unknown> | null;
  mandate?: Record<string, unknown> | null;
}) {
  const calls: string[] = [];
  const fetchImpl = (async (input: RequestInfo | URL) => {
    const url = String(input);
    calls.push(url);
    if (url.includes("/rest/v1/vouchguard_passes")) {
      return Response.json(rows.pass === null ? [] : [rows.pass]);
    }
    if (url.includes("/rest/v1/mandates")) {
      return Response.json(rows.mandate === undefined || rows.mandate === null ? [] : [rows.mandate]);
    }
    throw new Error(`unexpected fetch ${url}`);
  }) as typeof fetch;
  const source = createPassArtifactSource({
    supabaseUrl: URL,
    serviceRoleKey: KEY,
    fetchImpl,
    now: () => NOW,
    render: ({ voided }) => ({
      bytes: new TextEncoder().encode(JSON.stringify({ voided })),
      lastModified: NOW.toISOString(),
    }),
  });
  return { source, calls };
}

describe("pass artifact source (#1111)", () => {
  it("a hosted mandates.state = revoked makes the next pass fetch return voided=1", async () => {
    const { source, calls } = sourceWith({
      pass: passRow({ mandate_serial: MANDATE }),
      mandate: { state: "revoked", revoked_at: "2026-12-15T10:00:00.000Z" },
    });
    const artifact = await source.get("pass.app.vouchguard", "pass-1");
    expect(artifact).not.toBeNull();
    expect(artifact?.voided).toBe(1);
    expect(calls.some((url) => url.includes("/rest/v1/mandates") && url.includes(`serial=eq.${MANDATE}`))).toBe(true);
    expect(new TextDecoder().decode(artifact!.bytes)).toBe(JSON.stringify({ voided: 1 }));
  });

  it("a pass with no mandate is unaffected and its mandate is never fetched", async () => {
    const { source, calls } = sourceWith({
      pass: passRow({ mandate_serial: "no-mandate" }),
      mandate: { state: "revoked", revoked_at: "2026-12-15T10:00:00.000Z" },
    });
    const artifact = await source.get("pass.app.vouchguard", "pass-1");
    expect(artifact?.voided).toBe(0);
    expect(calls.some((url) => url.includes("/rest/v1/mandates"))).toBe(false);
  });

  it("an active linked mandate leaves the pass unvoided, and a revoked pass row voids it", async () => {
    const active = sourceWith({
      pass: passRow({ mandate_serial: MANDATE }),
      mandate: { state: "active", revoked_at: null },
    });
    expect((await active.source.get("pass.app.vouchguard", "pass-1"))?.voided).toBe(0);

    const revoked = sourceWith({
      pass: passRow({ mandate_serial: "no-mandate", revoked_at: "2026-12-15T10:00:00.000Z" }),
    });
    expect((await revoked.source.get("pass.app.vouchguard", "pass-1"))?.voided).toBe(1);
  });

  it("an unreachable mandate read fails closed instead of serving an active pass", async () => {
    const fetchImpl = (async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/rest/v1/vouchguard_passes")) return Response.json([passRow({ mandate_serial: MANDATE })]);
      return new Response(null, { status: 503 });
    }) as typeof fetch;
    const source = createPassArtifactSource({
      supabaseUrl: URL,
      serviceRoleKey: KEY,
      fetchImpl,
      render: () => ({ bytes: new Uint8Array([1]), lastModified: NOW.toISOString() }),
    });
    expect(await source.get("pass.app.vouchguard", "pass-1")).toBeNull();
  });
});
