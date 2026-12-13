import {
  PERMIT2_METHOD,
  PERMIT2_SCAN_URL,
  type Permit2View,
} from "@/lib/lab-market";

/**
 * #1023 — the dated Permit2 panel on `/lab`.
 *
 * The two figures are single text nodes so the page prints exactly the string the module
 * builds from the JSON; the test extracts these markers and compares them with the file.
 * The window and the scan date travel inside each line, not in a footnote, because a count
 * separated from the window it was counted over is not a measurement.
 */
export function Permit2Panel({ view }: { view: Permit2View }) {
  return (
    <div style={{ marginTop: 12 }}>
      <p data-lab-permit2-x402="line" style={{ margin: 0, fontSize: 14, lineHeight: 1.6 }}>
        {view.x402.line}
      </p>
      <p data-lab-permit2-market="line" style={{ margin: "6px 0 0", fontSize: 14, lineHeight: 1.6 }}>
        {view.market.line}
      </p>

      {view.x402.state === "measured" &&
      view.x402.tipAtLastScan !== null &&
      view.x402.tipAtLastScan > view.x402.toBlock ? (
        <p style={{ marginTop: 8, fontSize: 12.5, lineHeight: 1.65, opacity: 0.75 }}>
          The x402 line covers the saved cursor: blocks{" "}
          {(view.x402.toBlock + 1).toLocaleString("en-US")}..
          {view.x402.tipAtLastScan.toLocaleString("en-US")} are not yet scanned. The cursor is in the scan
          file, so a later run resumes there rather than restarting.
        </p>
      ) : null}

      <p style={{ marginTop: 10, fontSize: 12.5, lineHeight: 1.65, opacity: 0.8 }}>
        Scan file:{" "}
        <a className="underline underline-offset-2" href={PERMIT2_SCAN_URL} rel="noopener">
          docs/state/permit2-usage.json
        </a>
        {" · "}
        <a className="underline underline-offset-2" href="#permit2-method">
          method
        </a>
        . The x402 figure is proxy-filtered; the market figure is not, so the two are not a
        ratio of one another.
      </p>

      <p id="permit2-method" style={{ marginTop: 6, fontSize: 12.5, lineHeight: 1.65, opacity: 0.8 }}>
        <strong>Method.</strong> {PERMIT2_METHOD}
      </p>
    </div>
  );
}
