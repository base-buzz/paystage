"use client";

import { useState } from "react";

/**
 * The public console's one job: run one payment check and show the verdict.
 *
 * It used to render eight components from four different jobs on the same route. The trust panels now live on
 * `/status` and the flight deck on the admin host; what is left here is the thirty-second try-it path — one scenario,
 * one verdict, and (below the fold) one copy-paste MCP config.
 *
 * The scenario is the unknown-payee case on purpose: it is the one a spend cap cannot catch, so the first verdict a
 * stranger sees is the reason the product exists. It calls the public `/api/try` route, not the gated
 * `/api/scenarios` route, so a visitor with no session gets a real answer instead of a 401.
 */

type TryResult = {
  scenario: string;
  status: number;
  latencyMs: number;
  verdictHeader?: string | null;
  response?: {
    decision?: string;
    reasons?: unknown[];
    rule?: string;
    [key: string]: unknown;
  };
  error?: string;
};

const SCENARIO = "unknown_payee";
const PAYMENT = "0.002 USDC → 0x1111…1111 (not on the allowlist)";

function decisionClass(decision: string | undefined): string {
  if (decision === "do_not_pay" || decision === "deny") return "decision decision-block";
  if (decision === "review") return "decision decision-review";
  if (decision === "pay" || decision === "allow") return "decision decision-allow";
  if (decision === "error") return "decision decision-error";
  return "decision";
}

function readableReason(reason: unknown): string {
  if (typeof reason === "string") return reason;
  try {
    const text = JSON.stringify(reason);
    return text ?? String(reason);
  } catch {
    return String(reason);
  }
}

export function TryItConsole() {
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<TryResult | null>(null);

  async function run() {
    setBusy(true);
    setResult(null);
    try {
      const res = await fetch("/api/try", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ scenario: SCENARIO }),
      });
      setResult((await res.json()) as TryResult);
    } catch (error) {
      setResult({
        scenario: SCENARIO,
        status: 0,
        latencyMs: 0,
        error: error instanceof Error ? error.message : String(error),
      });
    } finally {
      setBusy(false);
    }
  }

  const decision = result?.response?.decision;
  const responseReasons = result?.response?.reasons;
  const reasons = Array.isArray(responseReasons) ? responseReasons : [];

  return (
    <section className="console-try panel" aria-labelledby="try-it-heading" data-fold="above">
      <div className="console-try-copy">
        <p className="console-eyebrow">One scenario · one verdict</p>
        <h2 id="try-it-heading" className="console-try-title">
          A payee the policy has never seen.
        </h2>
        <p className="console-try-lede">
          The amount is small enough to pass a spend cap. The address is not on the allowlist, so the rule that fires is
          the payee rule — the case a wallet cannot catch on its own.
        </p>
      </div>

      <div className="console-try-action">
        <code className="console-payment">{PAYMENT}</code>
        <button
          type="button"
          className="console-cta"
          data-cta="try-it"
          onClick={run}
          disabled={busy}
        >
          {busy ? "Running the check…" : "Run the payment check"}
        </button>
        <p className="console-try-note">One POST to the hosted API. Takes about a second.</p>
      </div>

      <ul className="console-try-facts">
        <li>No wallet, key or account.</li>
        <li>Nothing is signed and nothing moves on-chain.</li>
        <li>The verdict comes from the same evaluator the packages ship.</li>
      </ul>

      {result ? (
        <div className="console-verdict" aria-live="polite" data-verdict={decision ?? "error"}>
          <div className={decisionClass(decision)}>
            <strong>{decision ?? "no verdict"}</strong>
            <span className="muted">
              {" "}
              · HTTP {result.status || "—"} · {result.latencyMs} ms
            </span>
          </div>
          {result.response?.rule ? (
            <p className="console-rule">
              Rule that fired: <code>{result.response.rule}</code>
            </p>
          ) : null}
          {reasons.length > 0 ? (
            <ul className="reason-list">
              {reasons.map((reason, index) => (
                <li key={index}>{readableReason(reason)}</li>
              ))}
            </ul>
          ) : null}
          {result.error ? (
            <p className="decision decision-error" role="alert">
              {result.error}
            </p>
          ) : null}
          {result.response ? (
            <details className="detail-block">
              <summary>Full response</summary>
              <pre>{JSON.stringify(result.response, null, 2)}</pre>
            </details>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
