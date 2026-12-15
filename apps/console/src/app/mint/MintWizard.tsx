"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

import type { HostedPaymentMode } from "@/lib/hosted-endpoints";
import { historyBasis, type MintKind } from "@/lib/mint/kind";

/**
 * The wizard, in two steps and no more: paste a source, then mint what we saw.
 *
 * There is no glass package in this tree yet, so the actions use the existing landing buttons (`.lp-btn`) rather than
 * a glass component that does not exist. The rule still holds: actions are buttons, data is paper — the inspected
 * facts and the price are plain bordered cards, never frosted.
 */
interface SurfaceCheck {
  path: string;
  label: string;
  status: number | null;
  contentType: string | null;
  found: boolean;
  note: string | null;
}

interface Inspection {
  requestedUrl: string;
  finalUrl: string;
  status: number;
  contentType: string | null;
  title: string | null;
  bytes: number;
  bodyKind: string;
  redirects: string[];
  surfaces: SurfaceCheck[];
  inspectedAt: string;
}

interface Price {
  kind: MintKind;
  priceMicroUsd: number;
  lowUsd: number;
  highUsd: number;
  text: string;
  sample: number;
  pair: string;
  readOn: string;
  basis: string;
}

interface Quote {
  inspection: Inspection;
  price: Price;
  payTo: string;
  paymentMode: HostedPaymentMode;
}

const FIELD =
  "mt-2 w-full rounded-lg border border-[color:var(--lp-line)] bg-transparent px-4 py-3 text-base text-ink placeholder:text-ink/60 outline-none focus:border-[color:var(--lp-mint)]";
const CARD = "rounded-xl border border-[color:var(--lp-line)] bg-[color:var(--lp-surface)] p-5";

function bytesLabel(bytes: number): string {
  if (bytes < 1024) return `${bytes} bytes`;
  return `${(bytes / 1024).toFixed(1)} KB (${bytes.toLocaleString("en-US")} bytes)`;
}

function formatMicroUsd(micros: number): string {
  const whole = Math.floor(micros / 1_000_000);
  const fraction = String(micros % 1_000_000).padStart(6, "0").replace(/0+$/, "");
  return `$${whole}${fraction ? `.${fraction}` : ""}`;
}

export function MintWizard() {
  const router = useRouter();
  const [url, setUrl] = useState("");
  const [payTo, setPayTo] = useState("");
  const [kind, setKind] = useState<MintKind>("current");
  const [paymentMode, setPaymentMode] = useState<HostedPaymentMode>("exact");
  const [busy, setBusy] = useState<"inspect" | "mint" | null>(null);
  const [quote, setQuote] = useState<Quote | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function inspect(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy("inspect");
    setError(null);
    setQuote(null);
    try {
      const response = await fetch("/api/mint/inspect", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ url, kind, paymentMode }),
      });
      const payload = (await response.json()) as
        | { ok: true; inspection: Inspection; price: Price; payTo: string; paymentMode: HostedPaymentMode }
        | { ok: false; reason: string; detail: string };
      if (!response.ok || !payload.ok) {
        setError("detail" in payload ? payload.detail : "the source could not be inspected");
        return;
      }
      setQuote({
        inspection: payload.inspection,
        price: payload.price,
        payTo: payload.payTo,
        paymentMode: payload.paymentMode ?? paymentMode,
      });
    } catch {
      setError("the request did not reach the inspector");
    } finally {
      setBusy(null);
    }
  }

  async function mint() {
    setBusy("mint");
    setError(null);
    try {
      const response = await fetch("/api/mint", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(
          payTo.trim() ? { url, kind, paymentMode, pay_to: payTo.trim() } : { url, kind, paymentMode },
        ),
      });
      const payload = (await response.json()) as
        | { ok: true; id: string; receiptUrl: string }
        | { ok: false; reason: string; detail: string };
      if (!response.ok || !payload.ok) {
        setError("detail" in payload ? payload.detail : "the mint was not saved");
        return;
      }
      router.push(payload.receiptUrl);
    } catch {
      setError("the request did not reach the mint");
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="mt-10">
      <form className="max-w-2xl" onSubmit={inspect}>
        <label className="block text-sm font-medium text-ink/80" htmlFor="source-url">
          Source URL
        </label>
        <div className="flex flex-col gap-3 sm:flex-row">
          <input
            className={FIELD}
            id="source-url"
            name="url"
            type="url"
            inputMode="url"
            autoComplete="off"
            spellCheck={false}
            placeholder="https://example.com/data"
            value={url}
            onChange={(event) => setUrl(event.target.value)}
            required
          />
          <button
            className="lp-btn lp-btn-primary mt-2 h-12 shrink-0 px-6"
            style={{ height: 50 }}
            type="submit"
            disabled={busy !== null}
          >
            {busy === "inspect" ? "Inspecting…" : "Inspect this URL"}
          </button>
        </div>
        <label className="mt-6 block max-w-2xl text-sm font-medium text-ink/80" htmlFor="pay-to">
          Payout address (optional)
        </label>
        <input
          className={FIELD}
          id="pay-to"
          name="pay_to"
          type="text"
          inputMode="text"
          autoComplete="off"
          spellCheck={false}
          placeholder="0x… — leave blank to use the deployment default"
          value={payTo}
          onChange={(event) => setPayTo(event.target.value)}
        />
        <p className="mt-2 max-w-2xl text-xs leading-relaxed text-ink/55">
          A 0x-prefixed 20-byte address on Base where you receive the USDC. Leave blank to name this deployment&rsquo;s
          default treasury. We never hold the payment; the 402 challenge names the payee.
        </p>
        <fieldset className="mt-6 max-w-2xl">
          <legend className="text-sm font-medium text-ink/90">This dataset is</legend>
          <div className="mt-3 grid auto-rows-fr items-stretch gap-3 sm:grid-cols-2">
            <label
              className={`flex h-full cursor-pointer items-center gap-3 rounded-xl border p-4 text-sm ${
                kind === "current"
                  ? "border-[color:var(--lp-mint)] bg-[color:var(--lp-surface)]"
                  : "border-[color:var(--lp-line)]"
              }`}
            >
              <input
                checked={kind === "current"}
                className="mt-1"
                name="kind"
                onChange={() => {
                  setKind("current");
                  setQuote(null);
                }}
                type="radio"
                value="current"
              />
              <span>
                <span className="block font-semibold text-ink">Current value</span>
                <span className="mt-0.5 block text-xs leading-relaxed text-ink/75">
                  One snapshot or lookup — the price reads now.
                </span>
              </span>
            </label>
            <label
              className={`flex h-full cursor-pointer items-center gap-3 rounded-xl border p-4 text-sm ${
                kind === "history"
                  ? "border-[color:var(--lp-mint)] bg-[color:var(--lp-surface)]"
                  : "border-[color:var(--lp-line)]"
              }`}
            >
              <input
                checked={kind === "history"}
                className="mt-1"
                name="kind"
                onChange={() => {
                  setKind("history");
                  setQuote(null);
                }}
                type="radio"
                value="history"
              />
              <span>
                <span className="block font-semibold text-ink">History series</span>
                <span className="mt-0.5 block text-xs leading-relaxed text-ink/75">
                  Records over time. Defaults to 2.5× the comparable current price.
                </span>
              </span>
            </label>
          </div>
          {kind === "history" ? (
            <p className="mt-3 rounded-lg border border-[color:var(--lp-line)] bg-[color:var(--lp-surface)] p-4 text-xs leading-relaxed text-ink/75">
              {historyBasis()}
            </p>
          ) : null}
        </fieldset>
        <fieldset className="mt-6 max-w-2xl">
          <legend className="text-sm font-medium text-ink/90">Payment rails</legend>
          <div className="mt-3 grid items-stretch gap-3 sm:auto-rows-fr sm:grid-cols-2">
            <label
              className={`flex h-full cursor-pointer items-start gap-3 rounded-xl border p-4 text-sm ${
                paymentMode === "exact"
                  ? "border-[color:var(--lp-mint)] bg-[color:var(--lp-surface)]"
                  : "border-[color:var(--lp-line)]"
              }`}
            >
              <input
                checked={paymentMode === "exact"}
                className="mt-1"
                name="paymentMode"
                onChange={() => {
                  setPaymentMode("exact");
                  setQuote(null);
                }}
                type="radio"
                value="exact"
              />
              <span>
                <span className="block font-semibold text-ink">USDC exact only</span>
                <span className="mt-0.5 block text-xs leading-relaxed text-ink/75">
                  Standard x402 on Base. The deposit is on-chain and the seller can see the payer.
                </span>
              </span>
            </label>
            <label
              className={`flex h-full cursor-pointer items-start gap-3 rounded-xl border p-4 text-sm ${
                paymentMode === "private"
                  ? "border-[color:var(--lp-mint)] bg-[color:var(--lp-surface)]"
                  : "border-[color:var(--lp-line)]"
              }`}
            >
              <input
                checked={paymentMode === "private"}
                className="mt-1"
                name="paymentMode"
                onChange={() => {
                  setPaymentMode("private");
                  setQuote(null);
                }}
                type="radio"
                value="private"
              />
              <span>
                <span className="block font-semibold text-ink">Private rail</span>
                <span className="mt-0.5 block text-xs leading-relaxed text-ink/75">
                  Privacy Pass blind token or Cashu ecash beside USDC exact. A redeemed token is not written beside the
                  deposit in the seller&rsquo;s log; the seller still sees the caller&rsquo;s IP, time and request.
                </span>
              </span>
            </label>
          </div>
          {paymentMode === "private" ? (
            <p className="mt-3 border-l-2 border-[color:var(--lp-mint)] pl-3 text-xs leading-relaxed text-ink/75">
              The private rail is unlinkability of the on-chain deposit from the call in the seller&rsquo;s own record &mdash;
              not anonymity from the seller, the issuer or Cloudflare. A replayed token is refused.{" "}
              <a className="underline" href="https://paystage.xyz/privacy">
                What is private, and what is not
              </a>
              .
            </p>
          ) : null}
        </fieldset>
        <p className="mt-4 max-w-2xl text-xs leading-relaxed text-ink/55">
          We fetch it from our server once: http(s) only, public addresses only, no redirects off the public internet,
          a 5-second timeout and a 256 KB body cap.
        </p>
      </form>

      {error ? (
        <p className="mt-6 max-w-2xl rounded-lg border border-amber-500/40 bg-amber-500/5 p-4 text-sm text-ink/80" role="alert">
          {error}
        </p>
      ) : null}

      {quote ? (
        <div className="mt-10 space-y-5">
          <section aria-labelledby="facts-heading" className={CARD}>
            <h2 className="text-base font-semibold text-ink" id="facts-heading">
              What we saw
            </h2>
            <dl className="mt-4 grid gap-x-6 gap-y-3 text-sm sm:grid-cols-[11rem_1fr]">
              <dt className="text-ink/55">Final URL</dt>
              <dd className="min-w-0 break-words font-mono text-ink/85">{quote.inspection.finalUrl}</dd>
              <dt className="text-ink/55">HTTP status</dt>
              <dd className="font-mono text-ink/85">{quote.inspection.status}</dd>
              <dt className="text-ink/55">Content type</dt>
              <dd className="min-w-0 break-words font-mono text-ink/85">
                {quote.inspection.contentType ? (
                  <span className="whitespace-nowrap">{quote.inspection.contentType}</span>
                ) : (
                  "not declared"
                )}
              </dd>
              <dt className="text-ink/55">Title</dt>
              <dd className="text-ink/85">{quote.inspection.title ?? "no <title> element"}</dd>
              <dt className="text-ink/55">Body size</dt>
              <dd className="font-mono text-ink/85">{bytesLabel(quote.inspection.bytes)}</dd>
              <dt className="text-ink/55">Redirects</dt>
              <dd className="font-mono text-ink/85">
                {quote.inspection.redirects.length === 0 ? "none followed" : quote.inspection.redirects.join(" → ")}
              </dd>
              <dt className="text-ink/55">Inspected at</dt>
              <dd className="font-mono text-ink/85">{quote.inspection.inspectedAt}</dd>
            </dl>

            <h3 className="mt-6 text-sm font-semibold text-ink">Machine-readable surfaces</h3>
            <ul className="mt-2 space-y-1.5 text-sm">
              {quote.inspection.surfaces.map((surface) => (
                <li className="flex flex-wrap items-baseline gap-x-3" key={surface.path}>
                  <span className="font-mono text-ink/85">{surface.path}</span>
                  <span className={surface.found ? "text-ink/70" : "text-ink/45"}>
                    {surface.found ? `found (${surface.status})` : surface.note ?? "not found"}
                  </span>
                </li>
              ))}
            </ul>
            {quote.inspection.surfaces.length === 0 ? (
              <p className="mt-2 text-sm text-ink/55">
                Not checked: the source did not answer a document status, so there was nothing to look beside.
              </p>
            ) : null}
          </section>

          <section aria-labelledby="price-heading" className={CARD}>
            <h2 className="text-base font-semibold text-ink" id="price-heading">
              The price we can defend
            </h2>
            <p className="mt-2 text-2xl font-semibold tracking-tight text-ink">
              {quote.price.text}{" "}
              <span className="text-sm font-normal text-ink/55">
                per call · {quote.price.pair} ·{" "}
                {quote.price.kind === "history" ? "history series" : "current value"}
              </span>
            </p>
            <p className="mt-2 text-sm leading-relaxed text-ink/65">{quote.price.basis}</p>
            <p className="mt-3 text-sm leading-relaxed text-ink/65">
              The minted price would be <span className="font-mono">{formatMicroUsd(quote.price.priceMicroUsd)}</span> per
              call —{" "}
              {quote.price.kind === "history"
                ? "2.5× the comparable current-value median."
                : "the median of that population."}{" "}
              You can change it after minting; the receipt shows the price the challenge actually carries.
            </p>
            <p className="mt-3 text-xs leading-relaxed text-ink/50">
              Licence: you are responsible for the rights to the source. mint402 does not license its data, does not
              claim any rights in it, and does not check that you are allowed to resell it; the terms you publish are
              your own.
            </p>
          </section>

          <section aria-labelledby="mint-heading" className={CARD}>
            <h2 className="text-base font-semibold text-ink" id="mint-heading">
              Mint the endpoint
            </h2>
            <dl className="mt-3 grid gap-x-6 gap-y-2 text-sm sm:grid-cols-[11rem_1fr]">
              <dt className="text-ink/55">Payment goes to</dt>
              <dd className="min-w-0 break-words font-mono text-ink/85">
                {payTo.trim() || quote.payTo}
                <span className="mt-1 block font-sans text-xs text-ink/55">
                  {payTo.trim() ? "Your payout address (seller-supplied)." : "Deployment default (no seller address supplied)."}
                </span>
              </dd>
              <dt className="text-ink/55">Endpoint</dt>
              <dd className="text-ink/85">
                A registered hosted 402 on this Worker; the URL is assigned at mint and printed on the receipt.
              </dd>
              <dt className="text-ink/55">Listing</dt>
              <dd className="text-ink/85">The hosted-endpoint list, linked from the receipt.</dd>
              <dt className="text-ink/55">Payment rails</dt>
              <dd className="text-ink/85">
                {quote.paymentMode === "private"
                  ? "Private rail — Privacy Pass blind token or Cashu ecash, beside USDC exact"
                  : "USDC exact only (x402 on Base)"}
              </dd>
            </dl>
            <button
              className="lp-btn lp-btn-primary mt-5 h-12 px-6"
              type="button"
              onClick={mint}
              disabled={busy !== null}
            >
              {busy === "mint" ? "Minting…" : "Mint this endpoint"}
            </button>
            <p className="mt-2 text-xs leading-relaxed text-ink/50">
              Minting writes the request row and registers the 402. It does not deploy a Worker, move money, or list the
              endpoint anywhere outside this project.
            </p>
          </section>
        </div>
      ) : null}
    </div>
  );
}
