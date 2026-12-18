import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { MachineView } from "@/components/admin/tabs/MachineTab";
import { readLoopTelemetry } from "@/lib/admin-loop";
import { fixtureMachine, fixtureTelemetryManager, fixtureTelemetryManagerSnapshot } from "@/lib/admin-fixtures";
import {
  NOT_RECORDED,
  NOT_REPORTED,
  parseTelemetryManagerSnapshot,
  readTelemetryManagerSnapshot,
  type TelemetryManagerSnapshot,
} from "@/lib/admin-telemetry";
import type { SelectResult } from "@/lib/supabase";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

function renderWith(snapshot: TelemetryManagerSnapshot, extra: Partial<ReturnType<typeof fixtureMachine>> = {}): string {
  const data = {
    ...fixtureMachine(),
    telemetryManager: {
      state: "ok" as const,
      source: "supabase" as const,
      asOf: snapshot.generatedAt ?? snapshot.at,
      snapshot,
    },
    ...extra,
  };
  return renderToStaticMarkup(createElement(MachineView, { data }));
}

function panelChunk(markup: string, id: string): string {
  const chunks = markup.split(/<section\b/).slice(1);
  const chunk = chunks.find((part) => part.includes(`data-panel="${id}"`));
  if (!chunk) throw new Error(`missing panel ${id}`);
  return chunk;
}

function figureChunk(markup: string, id: string): string {
  const match = new RegExp(`<div class="admin-figure" data-count-id="${id}">[\\s\\S]*?</div>`).exec(markup);
  if (!match) throw new Error(`missing figure ${id}`);
  return match[0];
}

describe("the TM snapshot fixture renders on the Machine tab", () => {
  it("shows host vitals, seven zones, alerts, waiting-on-Dave, approval stalls and schedule health", () => {
    const snapshot = fixtureTelemetryManagerSnapshot();
    const markup = renderWith(snapshot);

    expect(panelChunk(markup, "machine-tm-vitals")).toContain("19,033 MB");
    expect(panelChunk(markup, "machine-tm-vitals")).toContain("62,147 MB");
    expect(panelChunk(markup, "machine-tm-vitals")).toContain("43,114 MB");
    expect(panelChunk(markup, "machine-tm-vitals")).toContain("398.6 GB");
    expect(panelChunk(markup, "machine-tm-vitals")).toContain("2.41");
    expect(figureChunk(markup, "tm-oom-kills")).toContain('data-value="0"');
    expect(figureChunk(markup, "tm-oom-kills")).toContain('data-count-state="zero"');

    const traffic = panelChunk(markup, "machine-tm-traffic");
    for (const zone of snapshot.zones ?? []) {
      expect(traffic).toContain(`data-zone="${zone.name}"`);
    }
    expect((traffic.match(/data-zone="/g) ?? []).length).toBe(7);
    expect(traffic).toContain("3,339");
    expect(traffic).toContain("111,391,997");

    const alerts = panelChunk(markup, "machine-tm-alerts");
    for (const key of ["main-broken", "dave-queue", "stale:bm", "missing:router", "missing:rm"]) {
      expect(alerts).toContain(`data-alert-key="${key}"`);
    }
    expect(figureChunk(markup, "tm-waiting-on-dave")).toContain('data-value="30"');
    expect(figureChunk(markup, "tm-sessions-waiting-approval")).toContain('data-value="0"');
    expect(panelChunk(markup, "machine-tm-schedule")).toContain("0 of 14 targets unhealthy");
    expect(panelChunk(markup, "machine-tm-schedule")).toContain("Escalation triage");
    expect(panelChunk(markup, "machine-tm-schedule")).not.toContain("/home/dsh");
    expect(panelChunk(markup, "machine-tm-sources")).toContain('data-source-state="stale"');
    expect(panelChunk(markup, "machine-tm-sources")).toContain('data-source-state="missing"');

    // Every present block is complete; only the missing sources' timestamps say "not recorded".
    for (const id of ["machine-tm-vitals", "machine-tm-traffic", "machine-tm-alerts", "machine-tm-waiting", "machine-tm-schedule"]) {
      expect(panelChunk(markup, id), id).not.toContain(NOT_RECORDED);
    }
    expect(panelChunk(markup, "machine-tm-sources")).toContain(NOT_RECORDED);
  });
});

describe("absence is 'not recorded', never zero", () => {
  it("absent vitals and schedule health blocks render the literal and draw no zero", () => {
    const snapshot: TelemetryManagerSnapshot = {
      ...fixtureTelemetryManagerSnapshot(),
      vitals: {
        at: null,
        memTotalMb: null,
        memAvailMb: null,
        memUsedMb: null,
        load1: null,
        oomKills: null,
        diskFreeGb: null,
      },
      scheduleHealth: null,
      waitingOnDave: null,
      sessions_waiting_approval: null,
      alerts: [],
      zones: null,
      sources: null,
    };
    const markup = renderWith(snapshot);
    const vitals = panelChunk(markup, "machine-tm-vitals");
    const schedule = panelChunk(markup, "machine-tm-schedule");
    expect(vitals.split(NOT_RECORDED).length - 1).toBeGreaterThanOrEqual(4);
    expect(vitals).not.toContain('data-value="0"');
    expect(schedule).toContain(NOT_RECORDED);
    expect(schedule).not.toContain('data-value="0"');
    expect(panelChunk(markup, "machine-tm-traffic")).toContain(NOT_RECORDED);
    expect(panelChunk(markup, "machine-tm-traffic")).not.toContain("data-zone=");
    expect(panelChunk(markup, "machine-tm-sources")).toContain(NOT_RECORDED);
  });

  it("an absent individual field renders 'not recorded', not 0", () => {
    const snapshot: TelemetryManagerSnapshot = {
      ...fixtureTelemetryManagerSnapshot(),
      vitals: { ...fixtureTelemetryManagerSnapshot().vitals, oomKills: null, diskFreeGb: null },
      scheduleHealth: {
        ...fixtureTelemetryManagerSnapshot().scheduleHealth!,
        unhealthy: null,
      },
    };
    const markup = renderWith(snapshot);
    expect(figureChunk(markup, "tm-oom-kills")).toContain(`data-value="${NOT_RECORDED}"`);
    expect(figureChunk(markup, "tm-oom-kills")).not.toContain('data-value="0"');
    expect(figureChunk(markup, "tm-disk-free")).toContain(`data-value="${NOT_RECORDED}"`);
    expect(figureChunk(markup, "tm-schedule-unhealthy")).toContain(`data-value="${NOT_RECORDED}"`);
    expect(panelChunk(markup, "machine-tm-schedule")).toContain(`${NOT_RECORDED} of 14 targets unhealthy`);
  });

  it("a missing field in the raw snapshot parses as null, never 0", () => {
    const parsed = parseTelemetryManagerSnapshot({
      at: "2026-12-18T01:02:23.890Z",
      vitals: { at: "2026-12-18T01:02:23.890Z", oomKills: null },
      alerts: [],
      waitingOnDave: null,
      sessions_waiting_approval: 0,
      scheduleHealth: null,
      sources: { router: { at: null, ageHours: null, fresh: false, stale: false, missing: true } },
    })!;
    expect(parsed.vitals.oomKills).toBeNull();
    expect(parsed.vitals.memTotalMb).toBeNull();
    expect(parsed.waitingOnDave).toBeNull();
    expect(parsed.sessions_waiting_approval).toBe(0);
    expect(parsed.scheduleHealth).toBeNull();
    expect(parsed.alerts).toEqual([]);
  });
});

describe("a measured zero stays zero", () => {
  it("renders 0 for OOM kills, waiting on Dave, approval stalls, zone requests and unhealthy of targets", () => {
    const base = fixtureTelemetryManagerSnapshot();
    const snapshot: TelemetryManagerSnapshot = {
      ...base,
      vitals: { ...base.vitals, oomKills: 0, load1: 0 },
      waitingOnDave: 0,
      sessions_waiting_approval: 0,
      alerts: [],
      zones: (base.zones ?? []).map((zone) => (zone.name === "402board.xyz" ? { ...zone, requests: 0, bytes: 0 } : zone)),
      scheduleHealth: { ...base.scheduleHealth!, unhealthy: 0, targets: 14 },
    };
    const markup = renderWith(snapshot);
    expect(figureChunk(markup, "tm-oom-kills")).toContain('data-value="0"');
    expect(figureChunk(markup, "tm-oom-kills")).toContain('data-count-state="zero"');
    expect(figureChunk(markup, "tm-load1")).toContain('data-value="0"');
    expect(figureChunk(markup, "tm-waiting-on-dave")).toContain('data-value="0"');
    expect(figureChunk(markup, "tm-sessions-waiting-approval")).toContain('data-value="0"');
    expect(figureChunk(markup, "tm-schedule-unhealthy")).toContain('data-value="0"');
    expect(panelChunk(markup, "machine-tm-schedule")).toContain("0 of 14 targets unhealthy");
    const zone = (panelChunk(markup, "machine-tm-traffic").match(/<tr[^>]*data-zone="402board\.xyz"[\s\S]*?<\/tr>/) ?? [""])[0];
    expect(zone).toContain(">0<");
    expect(zone).not.toContain(NOT_RECORDED);
    expect(panelChunk(markup, "machine-tm-alerts")).toContain("no current alerts");
    for (const id of ["machine-tm-vitals", "machine-tm-traffic", "machine-tm-alerts", "machine-tm-waiting", "machine-tm-schedule"]) {
      expect(panelChunk(markup, id), id).not.toContain(NOT_RECORDED);
    }
  });
});

describe("alerts [] and null are different facts", () => {
  it("a present empty alerts array renders 'no current alerts' and no absence banner", () => {
    const markup = renderWith({ ...fixtureTelemetryManagerSnapshot(), alerts: [] });
    expect(panelChunk(markup, "machine-tm-alerts")).toContain("no current alerts");
    expect(panelChunk(markup, "machine-tm-alerts")).not.toContain(NOT_RECORDED);
    expect(markup).not.toContain("data-absence-banner");
  });

  it("a null alerts block renders 'not recorded' and its own absence banner", () => {
    const markup = renderWith({ ...fixtureTelemetryManagerSnapshot(), alerts: null });
    expect(panelChunk(markup, "machine-tm-alerts")).toContain(NOT_RECORDED);
    expect(panelChunk(markup, "machine-tm-alerts")).not.toContain("no current alerts");
    expect(markup).toMatch(/data-absence-banner="Telemetry Manager · alerts"/);
    expect((markup.match(/data-absence-banner=/g) ?? []).length).toBe(1);
  });
});

describe("zone fields: errors null is 'not reported', failed zone traffic is not zero", () => {
  it("renders 'not reported' when a zone has errors: null", () => {
    const base = fixtureTelemetryManagerSnapshot();
    const snapshot: TelemetryManagerSnapshot = {
      ...base,
      zones: [
        ...(base.zones ?? []),
        { name: "failed.example", tag: null, ok: false, status: 502, requests: null, bytes: null, errors: "upstream 502" },
        { name: "quiet.example", tag: null, ok: true, status: 200, requests: 0, bytes: 0, errors: null },
      ],
    };
    const markup = renderWith(snapshot);
    const traffic = panelChunk(markup, "machine-tm-traffic");
    const zone = (traffic.match(/<tr[^>]*data-zone="402board\.com"[\s\S]*?<\/tr>/) ?? [""])[0];
    expect(zone).toContain(NOT_REPORTED);
    const failed = (traffic.match(/<tr[^>]*data-zone="failed\.example"[\s\S]*?<\/tr>/) ?? [""])[0];
    expect(failed).toContain(NOT_RECORDED);
    expect(failed).not.toContain(">0<");
    expect(failed).toContain("upstream 502");
    const quiet = (traffic.match(/<tr[^>]*data-zone="quiet\.example"[\s\S]*?<\/tr>/) ?? [""])[0];
    expect(quiet).toContain(">0<");
    expect(quiet).toContain(NOT_REPORTED);
  });
});

describe("the live path: loop API telemetry_manager or the Supabase snapshot row", () => {
  it("parses telemetry_manager from the loop API /telemetry payload", async () => {
    const snapshot = fixtureTelemetryManagerSnapshot();
    vi.stubEnv("LOOP_API_URL", "https://loop-api.test");
    vi.stubEnv("LOOP_API_TOKEN", "test-token");
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        new Response(
          JSON.stringify({
            generated_at: "2026-12-18T01:02:35.000Z",
            hours: [],
            sessions: [],
            queue: [],
            merge_health: null,
            telemetry_manager: snapshot,
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        ),
      ),
    );
    const read = await readLoopTelemetry();
    expect(read.ok).toBe(true);
    if (!read.ok) return;
    expect(read.telemetryManager).not.toBeNull();
    expect(read.telemetryManager?.vitals.memUsedMb).toBe(19033);
    expect(read.telemetryManager?.zones).toHaveLength(7);
    expect(read.telemetryManager?.alerts).toHaveLength(5);
  });

  it("reads the singleton Supabase row from the console Worker path", async () => {
    const snapshot = fixtureTelemetryManagerSnapshot();
    const selectRows = vi.fn(async (): Promise<SelectResult<{ generated_at?: unknown; updated_at?: unknown; snapshot?: unknown }>> => ({
      ok: true,
      rows: [{ generated_at: snapshot.generatedAt, updated_at: "2026-12-18T01:02:40.000Z", snapshot }],
    }));
    const read = await readTelemetryManagerSnapshot({ selectRows });
    expect(selectRows).toHaveBeenCalledWith(
      "admin_telemetry_snapshot",
      "id=eq.1&select=generated_at,updated_at,snapshot&limit=1",
    );
    expect(read.state).toBe("ok");
    expect(read.source).toBe("supabase");
    expect(read.asOf).toBe("2026-12-18T01:02:40.000Z");
    expect(read.snapshot?.zones).toHaveLength(7);
    expect(read.snapshot?.vitals.oomKills).toBe(0);
  });

  it("prefers the loop API block when it answered and does not query Supabase", async () => {
    const selectRows = vi.fn(async () => ({ ok: true as const, rows: [] }));
    const snapshot = fixtureTelemetryManagerSnapshot();
    const read = await readTelemetryManagerSnapshot({ loopSnapshot: parseTelemetryManagerSnapshot(snapshot), selectRows });
    expect(read.source).toBe("loop_api");
    expect(read.state).toBe("ok");
    expect(selectRows).not.toHaveBeenCalled();
  });

  it("names an absent table/row/snapshot as a state, never an empty snapshot", async () => {
    const missingTable = await readTelemetryManagerSnapshot({
      selectRows: async () => ({ ok: false, reason: "unreachable", status: 404 }),
    });
    expect(missingTable.state).toBe("missing_table");
    expect(missingTable.snapshot).toBeNull();

    const notPublished = await readTelemetryManagerSnapshot({
      selectRows: async () => ({ ok: true, rows: [] }),
    });
    expect(notPublished.state).toBe("not_published");

    const notRecorded = await readTelemetryManagerSnapshot({
      selectRows: async () => ({ ok: true, rows: [{ generated_at: null, updated_at: null, snapshot: null }] }),
    });
    expect(notRecorded.state).toBe("not_recorded");

    const forbidden = await readTelemetryManagerSnapshot({
      selectRows: async () => ({ ok: false, reason: "forbidden", status: 403 }),
    });
    expect(forbidden.state).toBe("forbidden");
  });

  it("when the live path is missing, one absence banner replaces every TM panel", async () => {
    const read = await readTelemetryManagerSnapshot({
      selectRows: async () => ({ ok: false, reason: "unreachable", status: 404 }),
    });
    expect(read.state).toBe("missing_table");
    const data = { ...fixtureMachine(), telemetryManager: read };
    const markup = renderToStaticMarkup(createElement(MachineView, { data }));
    expect(markup).toContain('data-absence-banner="Telemetry Manager · public.admin_telemetry_snapshot"');
    expect(markup).not.toContain('data-panel="machine-tm-');
    expect(markup).not.toContain("data-count-id=\"tm-");
    expect(fixtureTelemetryManager().state).toBe("ok");
  });
});
