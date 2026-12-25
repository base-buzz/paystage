"use client";

import { useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";

import { WrappedValue } from "@/components/WrappedValue";
import { parsePriceMicros } from "@/lib/hosted-endpoints";
import { historyBasis, type MintKind } from "@/lib/mint/kind";
import { MINT_BYTE_CAPS_COPY, REPLY_CAP_LABEL } from "@/lib/mint/limits";
import { MINT_TEMPLATES } from "@/lib/mint/templates";
import { MINT_TERMS_HASH, MINT_TERMS_POLICY_PATH, MINT_TERMS_VERSION } from "@/lib/mint/terms";
import { DERIVED_RATE_NOTE, PREVIEW_TIER, derivedRateSentence } from "@/lib/mint/tier";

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
  rows: number | null;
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

interface DatasetQuote {
  mode: "dataset";
  tier: { id: string; label: string; maxBytes: number; suggestedPriceMicroUsd: number };
  bytes: number;
  rows: number | null;
  suggestedPriceMicroUsd: number;
  suggestedPriceText: string;
  maxBytes: number;
  maxBytesLabel: string;
  basis: string;
}

type Quote =
  | { mode: "preview"; inspection: Inspection; price: Price; payTo: string }
  | { mode: "dataset"; inspection: Inspection; dataset: DatasetQuote; payTo: string };

type MintMode = "preview" | "dataset";

const FIELD =
  "mt-2 w-full rounded-lg border border-[color:var(--lp-line)] bg-transparent px-4 py-3 text-base text-ink placeholder:text-ink/70 outline-none focus:border-[color:var(--lp-mint)]";
const CARD = "rounded-xl border border-[color:var(--lp-line)] bg-[color:var(--lp-surface)] p-5";

function bytesLabel(bytes: number): string {
  if (bytes < 1024) return `${bytes} bytes`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB (${bytes.toLocaleString("en-US")} bytes)`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB (${bytes.toLocaleString("en-US")} bytes)`;
}

function formatMicroUsd(micros: number): string {
  const whole = Math.floor(micros / 1_000_000);
  const fraction = String(micros % 1_000_000).padStart(6, "0").replace(/0+$/, "");
  return `$${whole}${fraction ? `.${fraction}` : ""}`;
}

function plainPrice(micros: number): string {
  return formatMicroUsd(micros).replace(/^\$/, "");
}

export function MintWizard() {
  const router = useRouter();
  const sourceInput = useRef<HTMLInputElement>(null);
  const [url, setUrl] = useState("");
  const [payTo, setPayTo] = useState("");
  const [kind, setKind] = useState<MintKind>("current");
  const [mode, setMode] = useState<MintMode>("preview");
  const [privateRail, setPrivateRail] = useState<"blind-pack" | null>(null);
  const [price, setPrice] = useState("");
  const [wallet, setWallet] = useState("");
  const [termsAccepted, setTermsAccepted] = useState(false);
  const [busy, setBusy] = useState<"inspect" | "mint" | null>(null);
  const [quote, setQuote] = useState<Quote | null>(null);
  const [error, setError] = useState<string | null>(null);

  function chooseMode(next: MintMode) {
    setMode(next);
    setQuote(null);
    setError(null);
  }

  function fillTemplate(templateUrl: string) {
    setUrl(templateUrl);
    setQuote(null);
    setError(null);
    sourceInput.current?.focus();
  }

  async function inspect(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy("inspect");
    setError(null);
    setQuote(null);
    try {
      const response = await fetch("/api/mint/inspect", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ url, kind, mode }),
      });
      const payload = (await response.json()) as
        | { ok: true; mode: "preview"; inspection: Inspection; price: Price; payTo: string }
        | { ok: true; mode: "dataset"; inspection: Inspection; dataset: DatasetQuote; payTo: string }
        | { ok: false; reason: string; detail: string };
      if (!response.ok || !payload.ok) {
        setError("detail" in payload ? payload.detail : "the source could not be inspected");
        return;
      }
      if (payload.mode === "dataset") {
        setQuote({ mode: "dataset", inspection: payload.inspection, dataset: payload.dataset, payTo: payload.payTo });
        if (!price.trim()) setPrice(plainPrice(payload.dataset.suggestedPriceMicroUsd));
      } else {
        setQuote({ mode: "preview", inspection: payload.inspection, price: payload.price, payTo: payload.payTo });
      }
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
        body: JSON.stringify({
          url,
          kind,
          mode,
          ...(privateRail ? { privateRail } : {}),
          ...(payTo.trim() ? { pay_to: payTo.trim() } : {}),
          ...(mode === "dataset" && price.trim() ? { price: price.trim() } : {}),
          wallet,
          termsAccepted,
          termsHash: MINT_TERMS_HASH,
        }),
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

  const datasetPriceMicros =
    quote?.mode === "dataset" ? (parsePriceMicros(price) ?? quote.dataset.suggestedPriceMicroUsd) : null;

  return (
    <div className="mt-10">
      <section className="max-w-2xl" aria-labelledby="templates-heading">
        <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
          <h2 className="text-sm font-semibold text-ink" id="templates-heading">
            Template URLs
          </h2>
          <p className="text-xs text-ink/70">Working public APIs, no key — click one to fill the source field.</p>
        </div>
        <ul className="mt-3 grid gap-2 sm:grid-cols-2">
          {MINT_TEMPLATES.map((template) => (
            <li key={template.id}>
              <button
                className="h-full w-full rounded-xl border border-[color:var(--lp-line)] bg-[color:var(--lp-surface)] p-3 text-left transition hover:border-[color:var(--lp-mint)] focus-visible:border-[color:var(--lp-mint)]"
                data-template-url={template.url}
                onClick={() => fillTemplate(template.url)}
                type="button"
              >
                <span className="flex flex-wrap items-baseline gap-x-2">
                  <span className="text-sm font-semibold text-ink">{template.label}</span>
                  <span className="text-[11px] font-medium uppercase tracking-[0.08em] text-ink/60">{template.source}</span>
                </span>
                <span className="mt-0.5 block text-xs leading-relaxed text-ink/70">{template.what}</span>
                <code className="mt-2 block min-w-0 rounded-md border border-[color:var(--lp-line)] bg-black/15 px-2 py-1.5 font-mono text-[11px] leading-relaxed text-ink/70 [overflow-wrap:anywhere]">
                  <WrappedValue value={template.url} />
                </code>
              </button>
            </li>
          ))}
        </ul>
      </section>

      <form className="mt-8 max-w-2xl" onSubmit={inspect}>
        <label className="block text-sm font-medium text-ink/80" htmlFor="source-url">
          Source URL
        </label>
        <div className="flex flex-col gap-3 sm:flex-row">
          <input
            className={FIELD}
            ref={sourceInput}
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
          placeholder="0x… — leave blank for default"
          value={payTo}
          onChange={(event) => setPayTo(event.target.value)}
        />
        <p className="mt-2 max-w-2xl text-xs leading-relaxed text-ink/70">
          A 0x-prefixed 20-byte address on Base where you receive the USDC. Leave blank to use this deployment&rsquo;s
          default payTo; the 402 challenge and the receipt name whichever address is used.
        </p>

        <fieldset className="mt-6 max-w-2xl">
          <legend className="text-sm font-medium text-ink/80">How the endpoint delivers it</legend>
          <div className="mt-2 grid gap-3 sm:grid-cols-2">
            <label
              className={`flex cursor-pointer items-start gap-3 rounded-xl border p-4 text-sm ${
                mode === "preview"
                  ? "border-[color:var(--lp-mint)] bg-[color:var(--lp-surface)]"
                  : "border-[color:var(--lp-line)]"
              }`}
            >
              <input
                checked={mode === "preview"}
                className="mt-1"
                name="mode"
                onChange={() => chooseMode("preview")}
                type="radio"
                value="preview"
              />
              <span>
                <span className="block font-semibold text-ink">Preview mint</span>
                <span className="mt-0.5 block text-xs leading-relaxed text-ink/70">
                  A live fetch per paid call, returning the first {REPLY_CAP_LABEL}. Priced at the advertised median.
                </span>
              </span>
            </label>
            <label
              className={`flex cursor-pointer items-start gap-3 rounded-xl border p-4 text-sm ${
                mode === "dataset"
                  ? "border-[color:var(--lp-mint)] bg-[color:var(--lp-surface)]"
                  : "border-[color:var(--lp-line)]"
              }`}
            >
              <input
                checked={mode === "dataset"}
                className="mt-1"
                name="mode"
                onChange={() => chooseMode("dataset")}
                type="radio"
                value="dataset"
              />
              <span>
                <span className="block font-semibold text-ink">Dataset snapshot</span>
                <span className="mt-0.5 block text-xs leading-relaxed text-ink/70">
                  Stores the source at mint (up to 10 MB). Paid reads advance with <span className="font-mono">?offset=</span> or{" "}
                  <span className="font-mono">?range=</span> in {REPLY_CAP_LABEL} slices. You set the price.
                </span>
              </span>
            </label>
          </div>
        </fieldset>

        <fieldset className="mt-6 max-w-2xl">
          <legend className="text-sm font-medium text-ink/80">Payment rail</legend>
          <div className="mt-2 grid gap-3 sm:grid-cols-2">
            <label
              className={`flex cursor-pointer items-start gap-3 rounded-xl border p-4 text-sm ${
                privateRail === null
                  ? "border-[color:var(--lp-mint)] bg-[color:var(--lp-surface)]"
                  : "border-[color:var(--lp-line)]"
              }`}
            >
              <input
                checked={privateRail === null}
                className="mt-1"
                name="private_rail"
                onChange={() => setPrivateRail(null)}
                type="radio"
                value="standard"
              />
              <span>
                <span className="block font-semibold text-ink">Standard x402</span>
                <span className="mt-0.5 block text-xs leading-relaxed text-ink/70">
                  One payment per call. The challenge is the per-call x402 402 and the chain shows each payer.
                </span>
              </span>
            </label>
            <label
              className={`flex cursor-pointer items-start gap-3 rounded-xl border p-4 text-sm ${
                privateRail === "blind-pack"
                  ? "border-[color:var(--lp-mint)] bg-[color:var(--lp-surface)]"
                  : "border-[color:var(--lp-line)]"
              }`}
            >
              <input
                checked={privateRail === "blind-pack"}
                className="mt-1"
                name="private_rail"
                onChange={() => setPrivateRail("blind-pack")}
                type="radio"
                value="blind-pack"
              />
              <span>
                <span className="block font-semibold text-ink">Private rail — blind tokens</span>
                <span className="mt-0.5 block text-xs leading-relaxed text-ink/70">
                  One x402 payment buys 100 Privacy Pass tokens; each call presents one and makes no chain call, so
                  the call is not linked to the deposit. We still see the connection, time and call content.
                </span>
              </span>
            </label>
          </div>
        </fieldset>

        <fieldset className="mt-6 max-w-2xl">
          <legend className="text-sm font-medium text-ink/80">This dataset is</legend>
          <div className="mt-2 grid gap-3 sm:grid-cols-2">
            <label
              className={`flex cursor-pointer items-start gap-3 rounded-xl border p-4 text-sm ${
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
                <span className="mt-0.5 block text-xs leading-relaxed text-ink/70">
                  One snapshot or lookup — the price reads now.
                </span>
              </span>
            </label>
            <label
              className={`flex cursor-pointer items-start gap-3 rounded-xl border p-4 text-sm ${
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
                <span className="mt-0.5 block text-xs leading-relaxed text-ink/70">
                  Records over time. Defaults to 2.5× the comparable current price.
                </span>
              </span>
            </label>
          </div>
          {kind === "history" ? (
            <p className="mt-3 rounded-lg border border-[color:var(--lp-line)] bg-[color:var(--lp-surface)] p-3 text-xs leading-relaxed text-ink/65">
              {historyBasis()}
            </p>
          ) : null}
        </fieldset>
        <p className="mt-4 max-w-2xl text-xs leading-relaxed text-ink/70">
          We fetch it from our server once: http(s) only, public addresses only, no redirects off the public internet,
          and a 5-second timeout. {MINT_BYTE_CAPS_COPY}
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
              <dt className="text-ink/70">Final URL</dt>
              <dd className="min-w-0 break-words font-mono text-ink/85">{quote.inspection.finalUrl}</dd>
              <dt className="text-ink/70">HTTP status</dt>
              <dd className="font-mono text-ink/85">{quote.inspection.status}</dd>
              <dt className="text-ink/70">Content type</dt>
              <dd className="min-w-0 break-words font-mono text-ink/85">
                {quote.inspection.contentType ? (
                  <span className="whitespace-nowrap">{quote.inspection.contentType}</span>
                ) : (
                  "not declared"
                )}
              </dd>
              <dt className="text-ink/70">Title</dt>
              <dd className="text-ink/85">{quote.inspection.title ?? "no <title> element"}</dd>
              <dt className="text-ink/70">Body size</dt>
              <dd className="font-mono text-ink/85">{bytesLabel(quote.inspection.bytes)}</dd>
              <dt className="text-ink/70">Rows</dt>
              <dd className="font-mono text-ink/85">
                {quote.inspection.rows === null
                  ? "not readable from this document"
                  : `${quote.inspection.rows.toLocaleString("en-US")} ${quote.inspection.rows === 1 ? "row" : "rows"}`}
              </dd>
              <dt className="text-ink/70">Redirects</dt>
              <dd className="font-mono text-ink/85">
                {quote.inspection.redirects.length === 0 ? "none followed" : quote.inspection.redirects.join(" → ")}
              </dd>
              <dt className="text-ink/70">Inspected at</dt>
              <dd className="font-mono text-ink/85">{quote.inspection.inspectedAt}</dd>
            </dl>

            <h3 className="mt-6 text-sm font-semibold text-ink">Machine-readable surfaces</h3>
            <ul className="mt-2 space-y-1.5 text-sm">
              {quote.inspection.surfaces.map((surface) => (
                <li className="flex flex-wrap items-baseline gap-x-3" key={surface.path}>
                  <span className="font-mono text-ink/85">{surface.path}</span>
                  <span className={surface.found ? "text-ink/70" : "text-ink/65"}>
                    {surface.found ? `found (${surface.status})` : surface.note ?? "not found"}
                  </span>
                </li>
              ))}
            </ul>
            {quote.inspection.surfaces.length === 0 ? (
              <p className="mt-2 text-sm text-ink/70">
                Not checked: the source did not answer a document status, so there was nothing to look beside.
              </p>
            ) : null}
          </section>

          {quote.mode === "preview" ? (
            <section id="price" aria-labelledby="price-heading" className={CARD}>
              <h2 className="text-base font-semibold text-ink" id="price-heading">
                The price we can defend
              </h2>
              <p className="mt-2 text-2xl font-semibold tracking-tight text-ink">
                {quote.price.text}{" "}
                <span className="text-sm font-normal text-ink/70">
                  per call · {quote.price.pair} ·{" "}
                  {quote.price.kind === "history" ? "history series" : "current value"}
                </span>
              </p>
              <p className="mt-2 text-sm leading-relaxed text-ink/65">{quote.price.basis}</p>
              <p className="mt-3 text-sm leading-relaxed text-ink/65">
                The minted price would be <span className="font-mono">{formatMicroUsd(quote.price.priceMicroUsd)}</span>{" "}
                per call —{" "}
                {quote.price.kind === "history"
                  ? "2.5× the comparable current-value median."
                  : "the median of that population."}{" "}
                The preview mint stays at that median; the receipt shows the price the challenge actually carries.
              </p>
              <p className="mt-2 text-sm leading-relaxed text-ink/65">
                <span className="font-mono">{derivedRateSentence(quote.price.priceMicroUsd, PREVIEW_TIER)}</span>.{" "}
                {DERIVED_RATE_NOTE}
              </p>
              <p className="mt-3 text-xs leading-relaxed text-ink/65">
                Licence: you are responsible for the rights to the source. mint402 does not license its data, does not
                claim any rights in it, and does not check that you are allowed to resell it; the terms you publish are
                your own.
              </p>
            </section>
          ) : (
            <section id="price" aria-labelledby="price-heading" className={CARD}>
              <h2 className="text-base font-semibold text-ink" id="price-heading">
                Your price for this dataset
              </h2>
              <dl className="mt-4 grid gap-x-6 gap-y-2 text-sm sm:grid-cols-[11rem_1fr]">
                <dt className="text-ink/70">Size tier</dt>
                <dd className="font-mono text-ink/85">{quote.dataset.tier.label}</dd>
                <dt className="text-ink/70">Derived $/MB</dt>
                <dd className="min-w-0 break-words font-mono text-ink/85">
                  {derivedRateSentence(
                    datasetPriceMicros ?? quote.dataset.suggestedPriceMicroUsd,
                    quote.dataset.tier,
                  )}
                  <span className="mt-1 block font-sans text-xs leading-relaxed text-ink/70">{DERIVED_RATE_NOTE}</span>
                </dd>
                <dt className="text-ink/70">Snapshot</dt>
                <dd className="font-mono text-ink/85">{bytesLabel(quote.dataset.bytes)}</dd>
                <dt className="text-ink/70">Rows</dt>
                <dd className="font-mono text-ink/85">
                  {quote.dataset.rows === null
                    ? "not readable from this document"
                    : `${quote.dataset.rows.toLocaleString("en-US")} ${quote.dataset.rows === 1 ? "row" : "rows"}`}
                </dd>
                <dt className="text-ink/70">Storage cap</dt>
                <dd className="font-mono text-ink/85">{quote.dataset.maxBytesLabel}</dd>
              </dl>
              <label className="mt-4 block text-sm font-medium text-ink/80" htmlFor="dataset-price">
                Your price per call (USD)
              </label>
              <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                <input
                  className={`${FIELD} max-w-xs`}
                  id="dataset-price"
                  inputMode="decimal"
                  value={price}
                  onChange={(event) => setPrice(event.target.value)}
                  placeholder={quote.dataset.suggestedPriceText}
                />
                <span className="mt-0 text-xs text-ink/70 sm:mt-2">
                  tier suggestion {quote.dataset.suggestedPriceText}
                </span>
              </div>
              <p className="mt-3 text-sm leading-relaxed text-ink/65">
                The {quote.dataset.tier.label} tier covers a snapshot of {bytesLabel(quote.dataset.bytes)}
                {quote.dataset.rows === null
                  ? ""
                  : ` and ${quote.dataset.rows.toLocaleString("en-US")} ${quote.dataset.rows === 1 ? "row" : "rows"}`}
                . You set the price for this snapshot&rsquo;s size; it is not derived from the advertised-price median
                (the preview mint stays at that median). The 402 challenge will carry exactly this price.
              </p>
              <p className="mt-3 text-xs leading-relaxed text-ink/65">
                Licence: you are responsible for the rights to the source. mint402 does not license its data, does not
                claim any rights in it, and does not check that you are allowed to resell it; the terms you publish are
                your own.
              </p>
            </section>
          )}

          <section aria-labelledby="mint-heading" className={CARD}>
            <h2 className="text-base font-semibold text-ink" id="mint-heading">
              Mint the endpoint
            </h2>
            <dl className="mt-3 grid gap-x-6 gap-y-2 text-sm sm:grid-cols-[11rem_1fr]">
              <dt className="text-ink/70">Payment goes to</dt>
              <dd className="min-w-0 break-words font-mono text-ink/85">
                {payTo.trim() || quote.payTo}
                <span className="mt-1 block font-sans text-xs text-ink/70">
                  {payTo.trim() ? "Your payout address (seller-supplied)." : "Deployment default (no seller address supplied)."}
                </span>
              </dd>
              <dt className="text-ink/70">Endpoint</dt>
              <dd className="text-ink/85">
                {quote.mode === "dataset"
                  ? `A registered hosted 402 on this Worker serving the stored snapshot in ${REPLY_CAP_LABEL} range reads after payment; the URL is assigned at mint and printed on the receipt.`
                  : "A registered hosted 402 on this Worker; the URL is assigned at mint and printed on the receipt."}
              </dd>
              <dt className="text-ink/70">Price</dt>
              <dd className="text-ink/85">
                {quote.mode === "dataset"
                  ? `Your price${price.trim() ? ` ($${price.trim()})` : ""} for the ${quote.dataset.tier.label} tier — ${derivedRateSentence(
                      datasetPriceMicros ?? quote.dataset.suggestedPriceMicroUsd,
                      quote.dataset.tier,
                    )}`
                  : `${formatMicroUsd(quote.price.priceMicroUsd)} per call — the advertised median`}
              </dd>
              <dt className="text-ink/70">Listing</dt>
              <dd className="text-ink/85">The hosted-endpoint list, linked from the receipt.</dd>
            </dl>

            <div className="mt-5 border-t border-[color:var(--lp-line)] pt-5">
              <label className="block text-sm font-medium text-ink/80" htmlFor="mint-wallet">
                Wallet that accepts these terms
              </label>
              <input
                className={FIELD}
                id="mint-wallet"
                name="wallet"
                type="text"
                required
                minLength={42}
                maxLength={42}
                spellCheck={false}
                autoComplete="off"
                placeholder="0x… (42 characters)"
                value={wallet}
                onChange={(event) => setWallet(event.target.value)}
              />
              <p className="mt-1 text-xs leading-relaxed text-ink/70">
                Recorded on the mint row with the accepted terms hash and source URL. It is not a sign-in and is not
                verified on chain here. Payment still goes to the address shown above.
              </p>

              <label className="mt-4 flex items-start gap-3 text-sm leading-relaxed text-ink/75" htmlFor="mint-terms">
                <input
                  id="mint-terms"
                  name="termsAccepted"
                  type="checkbox"
                  className="mt-1 h-4 w-4 shrink-0"
                  checked={termsAccepted}
                  onChange={(event) => setTermsAccepted(event.target.checked)}
                />
                <span>
                  I accept the{" "}
                  <Link className="underline" href={MINT_TERMS_POLICY_PATH} target="_blank" rel="noopener">
                    mint402 terms ({MINT_TERMS_VERSION})
                  </Link>
                  : I am responsible for the source and my rights to resell it; mint402 does not verify accuracy,
                  legality or ownership, and may suspend an endpoint on a complaint or an illegal-content report.
                  <span className="mt-1 block break-all font-mono text-[11px] text-ink/65">
                    terms sha256 {MINT_TERMS_HASH}
                  </span>
                </span>
              </label>
            </div>

            <button
              className="lp-btn lp-btn-primary mt-5 h-12 px-6"
              type="button"
              onClick={mint}
              disabled={busy !== null || !termsAccepted}
            >
              {busy === "mint" ? "Minting…" : "Mint this endpoint"}
            </button>
            <p className="mt-2 text-xs leading-relaxed text-ink/70">
              Minting writes the request row with the accepted terms hash, wallet and source URL, and registers the 402.
              It does not deploy a Worker, move money, or list the endpoint anywhere outside this project.
            </p>
          </section>
        </div>
      ) : null}
    </div>
  );
}
