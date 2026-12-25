"use client";

import { useState } from "react";

/**
 * The one-field submission (#599, extended for the marketplace #1172): a host or paid resource URL
 * in, the probe's verdict out, no account.
 *
 * It shows what the **probe** saw, not what the submitter hoped. A listing appears in the
 * marketplace directory only when the resource answered a live x402 402 with a positive price and a
 * payee that resolved to a seller address; a refusal shows the reason, because "invalid" without a
 * reason is a wall.
 */
interface DiscoveryFile {
  id: string;
  label: string;
  url: string;
  status: number | null;
  published: boolean;
  statesPrice: boolean;
  statesPayee: string | null;
}

interface Result {
  ok?: boolean;
  listed?: boolean;
  host?: string;
  outcome?: "challenged" | "no-challenge" | "unreachable";
  probedAt?: string;
  payTo?: string | null;
  network?: string | null;
  priceUsdc?: string | null;
  detail?: string | null;
  meaning?: string;
  reason?: string;
  gate?: { ok: boolean; reason: string | null; payee: string | null };
  discovery?: DiscoveryFile[];
  listing?: {
    priceUsd?: string;
    payee?: string;
    network?: string;
    custody?: { whoTakesTheMoney?: string; statement?: string };
  } | null;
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
      const res = await fetch("/api/market/list", {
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
        Your seller host or paid resource URL
      </label>
      <div className="bs-submit-row">
        <input
          id="seller-url"
          type="text"
          name="url"
          required
          placeholder="https://api.your-project.com/paid"
          value={url}
          onChange={(event) => setUrl(event.target.value)}
          autoComplete="url"
          spellCheck={false}
        />
        <button type="submit" disabled={busy}>
          {busy ? "Probing…" : "Probe and list"}
        </button>
      </div>
      <p className="bs-submit-note">
        We request the URL once from our server. A listing appears in the{" "}
        <a href="/market">marketplace directory</a> only when it answers a live 402 with a positive price and a
        resolvable payee. No account, no email, no payment, and no custody — the seller&apos;s own payee takes the
        money.
      </p>

      {result ? (
        result.listed ? (
          <div className="bs-submit-result" role="status">
            <p>
              <strong>Listed:</strong> <strong>{result.host}</strong>
              {result.listing?.priceUsd ? ` at $${result.listing.priceUsd} USDC per request` : ""}
              {result.listing?.network ? ` on ${result.listing.network}` : ""}.
            </p>
            <p>
              Who takes the money: the seller&apos;s own payee{" "}
              <code>{result.listing?.payee ?? result.gate?.payee ?? result.payTo}</code>. 402board takes no custody.
            </p>
            {result.discovery && result.discovery.length > 0 ? (
              <p className="bs-submit-detail">
                Discovery files:{" "}
                {result.discovery
                  .map((file) => `${file.label} ${file.published ? "found" : "not published"}`)
                  .join(" · ")}
              </p>
            ) : null}
            <p className="bs-submit-detail">
              <a href="/market">See it in the marketplace directory →</a>
            </p>
          </div>
        ) : result.reason ? (
          <p className="bs-submit-result bs-submit-result-bad" role="status">
            <strong>Not listed:</strong> {result.reason}
            {result.payTo ? (
              <>
                {" "}
                (probe saw payee <code>{result.payTo}</code>
                {result.priceUsdc ? ` at ${result.priceUsdc} USDC` : ""})
              </>
            ) : null}
          </p>
        ) : (
          <div className="bs-submit-result" role="status">
            <p>
              <strong>{result.host}</strong> — <strong>{result.outcome}</strong>
              {result.probedAt ? `, probed ${result.probedAt.replace("T", " ").slice(0, 19)} UTC` : ""}.
            </p>
            <p>{result.meaning}</p>
            {result.detail ? <p className="bs-submit-detail">{result.detail}</p> : null}
          </div>
        )
      ) : null}
    </form>
  );
}
