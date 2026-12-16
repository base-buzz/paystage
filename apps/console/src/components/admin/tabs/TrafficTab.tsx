import {
  AbsenceBanner,
  AdminTable,
  Cell,
  EnumChip,
  Figure,
  FigureGrid,
  Panel,
  PanelGrid,
  ProvenanceSplit,
  TextCell,
  provenanceSplitRows,
} from "@/components/admin/tabs/parts";
import { BarChart } from "@/components/admin/BarChart";
import type { OverviewWindow } from "@/lib/admin-overview";
import { formatDay, formatInteger } from "@/lib/admin-format";
import { adminFixtureMode, fixtureTraffic } from "@/lib/admin-fixtures";
import {
  NPM_CI_FLOOR_SOURCE,
  readTraffic,
  type TrafficData,
  type TrafficReadState,
} from "@/lib/admin-traffic";
import { PROVENANCE_LABELS } from "@/lib/provenance";

/**
 * `?tab=traffic` — is anyone arriving?
 *
 * Four questions, no decorative charts:
 *   1. external calls and distinct external payers in the window (unknown-agent + client_package);
 *   2. the four-label provenance split for every call in the window;
 *   3. calls by channel, with the unknown row kept rather than dropped;
 *   4. npm downloads with our own CI floor subtracted, split by package, by version class
 *      (stable / canary / stage) and by day — every download figure saying "includes our CI".
 *
 * `0` and `never` are different measurements and are printed as different words: `0` is a
 * successful read of the window, `never` is an empty result across all recorded history.
 */

const TRAFFIC_FAILURE: Record<TrafficReadState, string> = {
  ok: "",
  not_configured: "the events table is not configured on this deployment (NEXT_PUBLIC_SUPABASE_URL is unset)",
  no_service_key: "the events table needs a service key the Worker does not have",
  forbidden: "the events table refused the read (401/403)",
  unreachable: "the events table did not answer",
  too_large: "the events read exceeded its row cap",
};

export interface CountWording {
  value: string;
  state: "positive" | "zero" | "never" | "unknown";
  label: string;
}

/**
 * Turn a measured count and its all-time existence probe into words that keep `0` and `never`
 * apart. Exported so the tests can pin the distinction without rendering a full tab.
 */
export function describeCount(
  count: number | null,
  ever: boolean | null,
  singular: string,
  plural: string,
): CountWording {
  if (count === null) {
    return { value: "unknown", state: "unknown", label: `unknown — the source did not answer` };
  }
  if (count > 0) {
    return {
      value: formatInteger(count),
      state: "positive",
      label: `${formatInteger(count)} ${count === 1 ? singular : plural} in this window`,
    };
  }
  if (ever === false) {
    return {
      value: "never",
      state: "never",
      label: `never — no ${singular} has ever been recorded`,
    };
  }
  return {
    value: "0",
    state: "zero",
    label:
      ever === true
        ? `0 in this window — a measured zero; ${plural} exist outside this window`
        : `0 in this window — all-time existence was not checked`,
  };
}

export function TrafficView({ data }: { data: TrafficData }) {
  const window: OverviewWindow = data.window;
  const eventsOk = data.read.state === "ok";
  const downloads = data.downloads;
  const downloadsUnavailable = downloads.measured === 0 && downloads.unreachable > 0;
  const downloadsState = downloads.measured === 0 ? "never" : (downloads.totalAboveFloor ?? 0) > 0 ? "positive" : "zero";
  const downloadsValue = downloads.measured === 0 ? "never" : formatInteger(downloads.totalAboveFloor ?? 0);
  const downloadsLabel =
    downloads.measured === 0
      ? "never — no package has ever been published (includes our CI)"
      : downloadsState === "zero"
        ? `0 above the CI floor in total — includes our CI; every measured download is within the ${formatInteger(downloads.floorPerWeek)}/wk floor`
        : `downloads above the CI floor in total — includes our CI (${formatInteger(downloads.floorPerWeek)}/wk floor subtracted per package)`;
  const rawState = downloads.measured === 0 ? "never" : (downloads.totalRaw ?? 0) > 0 ? "positive" : "zero";
  const classTotals = downloads.versionTotals;
  const classState = classTotals === null
    ? "unknown"
    : classTotals.stable + classTotals.canary + classTotals.stage + classTotals.other > 0
      ? "positive"
      : "zero";

  const classValue = (pkg: (typeof downloads.packages)[number], key: "stable" | "canary" | "stage" | "other"): string => {
    if (pkg.state !== "ok") return pkg.state === "never" ? "never" : "unknown";
    return pkg.versions ? formatInteger(pkg.versions[key]) : "unknown";
  };
  const showOtherClass =
    (classTotals?.other ?? 0) > 0 || downloads.packages.some((pkg) => (pkg.versions?.other ?? 0) > 0);
  const downloadHead = [
    "Package",
    "Stable",
    "Canary",
    "Stage",
    ...(showOtherClass ? ["Other"] : []),
    "Above CI floor",
    "Raw/week",
  ];
  const downloadNumeric = downloadHead.filter((head) => head !== "Package");

  const calls = describeCount(data.externalCalls, data.ever.externalCalls, "external call", "external calls");
  const payers = describeCount(data.externalPayers, data.ever.externalPayers, "external payer", "external payers");
  const channels = data.channels;

  return (
    <>
      {!eventsOk ? (
        <AbsenceBanner
          source="Traffic · events"
          what={`${TRAFFIC_FAILURE[data.read.state] ?? TRAFFIC_FAILURE.unreachable}. External calls, distinct external payers, the four-label provenance split and the channel table would be filled from it.`}
        />
      ) : null}
      {downloadsUnavailable ? (
        <AbsenceBanner
          source="Traffic · npm downloads"
          what={`${formatInteger(downloads.unreachable)} of ${formatInteger(downloads.packages.length)} package download reads failed, so no download figure is shown; an unreachable read is unknown, never zero.`}
        />
      ) : null}

      <PanelGrid>
        {eventsOk ? (
          <>
            <Panel
              id="traffic-external"
              title="External traffic"
              meaning="Calls from an unknown agent carrying a client package, and the distinct wallets behind them."
              source="events (source, client_package, payer)"
              meta={{ asOf: data.read.asOf, window, n: data.read.n, nLabel: "events in window" }}
              note="External means an unknown-agent row carrying a client_package. operator-agent is our own operator's labelled traffic and never enters the external count; all four labels are printed below."
            >
              <FigureGrid>
                <Figure state={calls.state} value={calls.value} label={`external calls · ${calls.label}`} />
                <Figure state={payers.state} value={payers.value} label={`distinct external payers · ${payers.label}`} />
              </FigureGrid>
              <p className="admin-label" style={{ margin: "var(--admin-gap-2) 0 0" }}>
                All calls in window by source
              </p>
              <ProvenanceSplit
                id="traffic-all-calls"
                rows={provenanceSplitRows(data.provenance, formatInteger)}
                label="All calls in window by source"
              />
            </Panel>

            <Panel
              id="traffic-sources"
              title="Calls by source (all four labels)"
              meaning="Every call in the window, split by who caused it — the same four-label split on the money figures."
              source="events.source"
              meta={{ asOf: data.read.asOf, window, n: data.read.n, nLabel: "events in window" }}
            >
              <AdminTable head={["Source", "Calls"]} numeric={["Calls"]}>
                {PROVENANCE_LABELS.map((label) => (
                  <tr key={label} data-provenance-row={label}>
                    <Cell label="Source">
                      <EnumChip kind="source" value={label} />
                    </Cell>
                    <TextCell label="Calls" value={formatInteger(data.provenance[label])} num />
                  </tr>
                ))}
              </AdminTable>
            </Panel>

            <Panel
              id="traffic-channels"
              title="Calls by channel"
              meaning="Which channel brought the call; calls with no channel stay visible as their own unknown row."
              source="events.channel"
              meta={{ asOf: data.read.asOf, window, n: data.read.n, nLabel: "events in window" }}
            >
              {channels === null || channels.total === 0 ? (
                <p className="admin-meta" data-count-state={data.ever.events === false ? "never" : "zero"} style={{ margin: 0 }}>
                  {data.ever.events === false
                    ? "never — no call has ever been recorded, so no channel can be attributed"
                    : "0 — no call in this window, so no channel can be attributed"}
                </p>
              ) : (
                <AdminTable head={["Channel", "Calls", "Latest day"]} numeric={["Calls"]}>
                  {channels.known.map((line) => (
                    <tr key={line.channel ?? "known"}>
                      <TextCell label="Channel" value={line.channel} />
                      <TextCell label="Calls" value={formatInteger(line.count)} num />
                      <TextCell label="Latest day" value={line.latest ? formatDay(line.latest) : "never"} />
                    </tr>
                  ))}
                  <tr data-channel-unknown>
                    <TextCell label="Channel" value="unknown channel" title="events.channel was absent or empty" />
                    <TextCell label="Calls" value={formatInteger(channels.unknown.count)} num />
                    <TextCell label="Latest day" value={channels.unknown.latest ? formatDay(channels.unknown.latest) : "never"} />
                  </tr>
                </AdminTable>
              )}
            </Panel>
          </>
        ) : null}

        {!downloadsUnavailable ? (
          <>
            <Panel
              id="traffic-downloads"
              title="npm downloads above the CI floor"
              meaning="Weekly npm installs split by package and by version class (stable / canary / stage), with our own CI floor subtracted; every download figure says includes our CI."
              source="api.npmjs.org/versions/<pkg>/last-week + downloads/range/last-week"
              meta={{
                asOf: downloads.readAt,
                window: "last-week",
                n: downloads.measured,
                nLabel: `packages measured (${formatInteger(downloads.unreachable)} unknown, ${formatInteger(downloads.never)} never published)`,
              }}
              note={`includes our CI: every download figure includes our CI. ${formatInteger(downloads.floorPerWeek)}/wk is subtracted from the Above CI floor column only; Stable, Canary, Stage, Raw/week and the per-day totals are raw and include our CI. Floor source: ${NPM_CI_FLOOR_SOURCE}.`}
              wide
            >
              <FigureGrid>
                <Figure state={downloadsState} value={downloadsValue} label={downloadsLabel} />
                <Figure
                  state={rawState}
                  value={downloads.measured === 0 ? "never" : formatInteger(downloads.totalRaw ?? 0)}
                  label="raw downloads last week (includes our CI; sum of the classes)"
                />
                {classTotals ? (
                  <>
                    <Figure
                      state={classState}
                      value={formatInteger(classTotals.stable)}
                      label="stable · raw last week (includes our CI)"
                    />
                    <Figure
                      state={classState}
                      value={formatInteger(classTotals.canary)}
                      label="canary · raw last week (includes our CI)"
                    />
                    <Figure
                      state={classState}
                      value={formatInteger(classTotals.stage)}
                      label="stage · raw last week (includes our CI)"
                    />
                    {classTotals.other > 0 ? (
                      <Figure
                        state={classState}
                        value={formatInteger(classTotals.other)}
                        label="other prerelease · raw last week (includes our CI)"
                      />
                    ) : null}
                  </>
                ) : null}
              </FigureGrid>
              <AdminTable head={downloadHead} numeric={downloadNumeric}>
                {downloads.packages.map((pkg) => (
                  <tr key={pkg.name}>
                    <TextCell label="Package" value={pkg.name} mono />
                    <TextCell
                      label="Stable"
                      value={classValue(pkg, "stable")}
                      title={pkg.state === "ok" ? `${classValue(pkg, "stable")} stable raw last-week downloads — includes our CI` : undefined}
                      num
                    />
                    <TextCell
                      label="Canary"
                      value={classValue(pkg, "canary")}
                      title={pkg.state === "ok" ? `${classValue(pkg, "canary")} canary raw last-week downloads — includes our CI` : undefined}
                      num
                    />
                    <TextCell
                      label="Stage"
                      value={classValue(pkg, "stage")}
                      title={pkg.state === "ok" ? `${classValue(pkg, "stage")} stage raw last-week downloads — includes our CI` : undefined}
                      num
                    />
                    {showOtherClass ? (
                      <TextCell
                        label="Other"
                        value={classValue(pkg, "other")}
                        title={pkg.state === "ok" ? `${classValue(pkg, "other")} other prerelease raw last-week downloads — includes our CI` : undefined}
                        num
                      />
                    ) : null}
                    <TextCell
                      label="Above CI floor"
                      value={pkg.state === "ok" ? formatInteger(pkg.aboveFloor ?? 0) : pkg.state === "never" ? "never" : "unknown"}
                      title={
                        pkg.state === "ok"
                          ? `${formatInteger(pkg.rawWeek ?? 0)}/wk raw, minus ${formatInteger(downloads.floorPerWeek)}/wk CI floor — includes our CI`
                          : pkg.state === "never"
                            ? "the npm registry returned 404 for this package"
                            : "the npm downloads API did not answer"
                      }
                      num
                    />
                    <TextCell
                      label="Raw/week"
                      value={pkg.state === "ok" ? formatInteger(pkg.rawWeek ?? 0) : pkg.state === "never" ? "never" : "unknown"}
                      title={
                        pkg.state === "ok"
                          ? `${formatInteger(pkg.rawWeek ?? 0)}/wk raw downloads — includes our CI`
                          : pkg.state === "never"
                            ? "the npm registry returned 404 for this package"
                            : "the npm downloads API did not answer"
                      }
                      num
                    />
                  </tr>
                ))}
              </AdminTable>
              {downloads.unreachable > 0 && downloads.measured > 0 ? (
                <p className="admin-meta" data-absence style={{ margin: 0 }}>
                  {formatInteger(downloads.unreachable)} package read(s) failed and render unknown, not zero.
                </p>
              ) : null}
            </Panel>
            {downloads.dailyTotals.length > 0 ? (
              <Panel
                id="traffic-downloads-daily"
                title="npm downloads by day"
                meaning="Last-week npm installs per day, summed across every measured package; raw daily counts include our CI."
                source="api.npmjs.org/downloads/range/last-week"
                meta={{
                  asOf: downloads.readAt,
                  window: "last-week",
                  n: downloads.dailyMeasured,
                  nLabel: `packages with a daily series (${formatInteger(downloads.unreachable)} unknown)`,
                }}
                note="Raw per-day totals include our CI. npm exposes version totals for the last week only, so a day cannot be split by version class."
                wide
              >
                <BarChart
                  title="Downloads per day"
                  bare
                  labelWidth="7rem"
                  valueWidth="4.5rem"
                  data={downloads.dailyTotals.map((point) => ({
                    key: formatDay(point.day),
                    count: point.downloads,
                    display: formatInteger(point.downloads),
                  }))}
                  emptyText="no daily download series was returned"
                />
              </Panel>
            ) : null}
          </>
        ) : null}
      </PanelGrid>
    </>
  );
}

export async function TrafficTab({ window }: { window: OverviewWindow }) {
  if (adminFixtureMode()) return <TrafficView data={{ ...fixtureTraffic(), window }} />;
  const data = await readTraffic(window);
  return <TrafficView data={data} />;
}
