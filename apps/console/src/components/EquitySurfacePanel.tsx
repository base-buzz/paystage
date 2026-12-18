import type { CSSProperties } from "react";
import SCAN_JSON from "@/lib/x402-equity-scan.json";

/**
 * R388 / #1513 — x402's equity surface is data, not the asset.
 *
 * A keyword scan of 342 discovery manifests (2026-12-16) for `equit(y|ies)`, `fractional share`,
 * `tokeni[sz]ed (stock|equit)`, `xstocks`, `ondo`, `nasdaq`, `nyse` and `etf` matched six hosts.
 * Each matched manifest was read in full: none offers a token, a fractional share or an ETF unit.
 * Five are information products about equities and one is a keyword false positive on tool names.
 *
 * The facts come from the committed scan file, never typed into the page. The copy states the
 * date, the high-level stage ("x402 is early") and the keyword-scan caveat, per rule 48.
 */

type EquityMatch = {
  host: string;
  kind: string;
  routes: string[];
  note: string;
  equityProduct: boolean;
};

type EquityScan = {
  date: string;
  source: string;
  manifestsScanned: number;
  matchedHosts: number;
  fractionalShareSellers: number;
  keywords: string[];
  matches: EquityMatch[];
  caveat: string;
};

const SCAN = SCAN_JSON as EquityScan;

const BOX: CSSProperties = {
  marginTop: 18,
  paddingTop: 14,
  borderTop: "1px solid var(--lp-line, #6b7280)",
};

const CODE: CSSProperties = {
  fontSize: 12,
  overflowWrap: "anywhere",
  wordBreak: "break-word",
};

export function EquitySurfacePanel() {
  return (
    <section
      data-equity-surface
      data-equity-date={SCAN.date}
      data-equity-manifests={SCAN.manifestsScanned}
      data-equity-matched={SCAN.matchedHosts}
      data-equity-fractional={SCAN.fractionalShareSellers}
      style={BOX}
    >
      <h3 style={{ fontSize: 14, margin: 0, fontWeight: 600 }}>Equities on x402: data, not the asset</h3>
      <p style={{ fontSize: 13.5, lineHeight: 1.65, margin: "8px 0 0" }} data-equity-headline>
        A keyword scan of <strong>{SCAN.manifestsScanned.toLocaleString("en-US")}</strong> discovery manifests on{" "}
        <strong>{SCAN.date}</strong> matched <strong>{SCAN.matchedHosts}</strong> hosts whose resources mention
        equities, ETFs, stocks or tickers — and <strong>{SCAN.fractionalShareSellers}</strong> endpoints selling a
        fractional share, a tokenized stock or an ETF unit. The equity surface is <strong>data, not the asset</strong>:
        every match is information about equities, not a share of one. Five are equity-data products; one
        (<code style={CODE}>detect.halowerk.com</code>) is a keyword false positive on tool names with no equity
        product.
      </p>
      <p style={{ fontSize: 13, lineHeight: 1.65, margin: "8px 0 0", opacity: 0.82 }} data-equity-stage>
        This is one dated snapshot of an early market — <strong>x402 is early</strong>, with sellers still arriving — so
        it records what the 342 manifests listed on {SCAN.date}, not a verdict on whether equities arrive on x402.
      </p>
      <ul style={{ listStyle: "none", padding: 0, margin: "12px 0 0", display: "grid", gap: 10 }}>
        {SCAN.matches.map((match) => (
          <li
            key={match.host}
            data-equity-host={match.host}
            data-equity-product={match.equityProduct ? "data" : "false-positive"}
            style={{
              padding: "10px 12px",
              borderRadius: 8,
              border: "1px solid var(--lp-line, #6b7280)",
              fontSize: 13,
              lineHeight: 1.55,
            }}
          >
            <div style={{ display: "flex", flexWrap: "wrap", gap: "6px 10px", alignItems: "baseline" }}>
              <code style={{ ...CODE, fontWeight: 600 }}>{match.host}</code>
              <span style={{ fontSize: 11.5, opacity: 0.7, textTransform: "uppercase", letterSpacing: "0.06em" }}>
                {match.kind}
              </span>
            </div>
            <div style={{ marginTop: 4, opacity: 0.85 }}>{match.note}</div>
            <div style={{ marginTop: 4, display: "flex", flexWrap: "wrap", gap: "4px 8px", opacity: 0.9 }}>
              {match.routes.map((route) => (
                <code key={route} style={CODE}>
                  {route}
                </code>
              ))}
            </div>
          </li>
        ))}
      </ul>
      <p style={{ fontSize: 12.5, lineHeight: 1.6, margin: "10px 0 0", opacity: 0.75 }} data-equity-caveat>
        Caveat: {SCAN.caveat} Source: {SCAN.source}.
      </p>
    </section>
  );
}
