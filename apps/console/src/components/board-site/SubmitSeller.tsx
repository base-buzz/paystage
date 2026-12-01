"use client";

import { useState } from "react";

/**
 * The one-field submission (#599): a URL in, the probe's verdict out, no account.
 *
 * It shows what the **probe** saw, not what the submitter hoped: the outcome, the host, the date, and — when a challenge parsed — the payee and network. A
 * refusal shows the reason, because "invalid" without a reason is a wall.
 */
interface Result {
  ok?: boolean;
  host?: string;
  outcome?: "challenged" | "no-challenge" | "unreachable";
  probedAt?: string;
  payTo?: string | null;
  network?: string | null;
  priceUsdc?: string | null;
  detail?: string | null;
  meaning?: string;
  reason?: string;
}

export function SubmitSeller() {
  const [url, setUrl] = useState("");
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<Result | null>(null);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setResult(null);
    try {
      const res = await fetch("/api/board/submit", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ url }),
      });
      setResult((await res.json()) as Result);
    } catch {
      setResult({ reason: "the submission could not be sent — try again" });
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="bs-submit">
      <label htmlFor="seller-url" className="bs-submit-label">
        Your seller URL
      </label>
      <div className="bs-submit-row">
        <input
          id="seller-url"
          type="url"
          name="url"
          required
          placeholder="https://api.your-project.com/paid"
          value={url}
          onChange={(event) => setUrl(event.target.value)}
          autoComplete="url"
          spellCheck={false}
        />
        <button type="submit" disabled={busy}>
          {busy ? "Probing…" : "Add and probe"}
        </button>
      </div>
      <p className="bs-submit-note">
        We request the URL once, from our server, and label the row by what it answers. No account, no email, and the address you submit is not stored
        against you.
      </p>

      {result ? (
        result.reason ? (
          <p className="bs-submit-result bs-submit-result-bad" role="status">
            <strong>Not accepted:</strong> {result.reason}
          </p>
        ) : (
          <div className="bs-submit-result" role="status">
            <p>
              <strong>{result.host}</strong> — <strong>{result.outcome}</strong>
              {result.probedAt ? `, probed ${result.probedAt.replace("T", " ").slice(0, 19)} UTC` : ""}.
            </p>
            <p>{result.meaning}</p>
            {result.payTo ? (
              <p className="bs-submit-detail">
                payee <code>{result.payTo}</code>
                {result.network ? ` · network ${result.network}` : ""}
                {result.priceUsdc ? ` · ${result.priceUsdc} USDC per call` : ""}
              </p>
            ) : null}
            {result.detail ? <p className="bs-submit-detail">{result.detail}</p> : null}
          </div>
        )
      ) : null}
    </form>
  );
}
