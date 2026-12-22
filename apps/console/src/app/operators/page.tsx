import type { Metadata } from "next";
import Link from "next/link";

import "../landing.css";

import { listExternalEndpoints } from "@/lib/external-registry";
import { HOSTED_BY_LABEL } from "@/lib/hosted-endpoints";
import { listHostedEndpoints } from "@/lib/hosted-registry";
import { ExternalEndpointsView } from "./ExternalEndpoints";
import { OperatorsView } from "./OperatorsView";

export const dynamic = "force-dynamic";
export const revalidate = 0;

export const metadata: Metadata = {
  title: "x402 endpoints — hosted and registered — 402board",
  description:
    "Endpoints hosted by 402board (a registered slug, a price, a handler and a payout address behind a real x402 402 challenge) and external endpoints sellers registered on their own servers. Hosted rows say hosted by 402board; external rows say registered, probed — not hosted.",
  alternates: { canonical: "https://paystage.xyz/operators" },
  robots: { index: true, follow: true },
};

const UNAVAILABLE: Record<"not_configured" | "unreadable", string> = {
  not_configured:
    "The hosted-endpoint registry is not configured on this deployment, so this page cannot say whether any endpoints exist.",
  unreadable:
    "The hosted-endpoint registry could not be read just now, so this page cannot say whether any endpoints exist. That is a failure on our side, not an empty list.",
};

const EXTERNAL_UNAVAILABLE: Record<"not_configured" | "unreadable", string> = {
  not_configured:
    "The registered-endpoint store is not configured on this deployment, so this page cannot say whether any external endpoints were registered.",
  unreadable:
    "The registered-endpoint store could not be read just now, so this page cannot say whether any external endpoints were registered. That is a failure on our side, not an empty list.",
};

/**
 * `/operators` — the public list of hosted and externally registered endpoints.
 *
 * The page states the two things a visitor cannot infer: **who the counterparty is** (`hosted by 402board` on every
 * hosted row, because we settle the payment and are the merchant of record for it), and **what is not built yet** (a
 * slug answers at this app's `/api/hosted/<slug>`, not at `<slug>.402board.com`; there is no ownership check and no
 * account). External rows say `registered, probed — not hosted` instead, because their seller's server answers the
 * challenge and receives the payment; no data flows through our proxy. An empty registry and an unreadable one render
 * differently for each list.
 */
export default async function OperatorsPage() {
  const [result, external] = await Promise.all([listHostedEndpoints(), listExternalEndpoints()]);
  const readAt = new Date().toISOString();

  return (
    <main className="mx-auto max-w-4xl px-6 py-16">
      <h1 className="text-3xl font-bold tracking-tight">x402 endpoints</h1>
      <p className="mt-3 text-sm leading-relaxed text-ink/70">
        402board lists two kinds of endpoint. <strong>Hosted</strong> endpoints run on this Worker: a visitor registers a
        slug, a price, a handler and a payout address, and the endpoint answers with a real x402 challenge and, when a
        payment settles, with the handler&rsquo;s output. <strong>Registered external</strong> endpoints stay on the
        seller&rsquo;s own server: the seller supplies the URL, price, networks, payTo and metadata, we record and probe
        it once, and the seller receives the payment directly.
      </p>
      <p className="mt-3 text-sm leading-relaxed text-ink/70">
        Every hosted listing says <strong>{HOSTED_BY_LABEL}</strong>. That is not a byline: when a payment to a hosted
        endpoint settles, 402board is the merchant of record for that settlement, and a listing that did not say so
        would hide the counterparty.
      </p>
      <p className="mt-3 text-sm leading-relaxed text-ink/70">
        Each listing names its source as <strong>source: seller-declared</strong> with the URL the seller supplied. We
        do not verify that URL, the data behind it, or the seller&rsquo;s right to resell it — that is the
        seller&rsquo;s claim. Read{" "}
        <Link className="underline" href="/mint/policy">
          what mint402 does and does not verify
        </Link>{" "}
        or{" "}
        <Link className="underline" href="/mint/report">
          report an endpoint
        </Link>
        .
      </p>

      <section aria-labelledby="hosted-heading">
        <h2 className="mt-10 text-xl font-semibold tracking-tight" id="hosted-heading">
          Hosted by 402board
        </h2>
        <p className="mt-2 text-sm leading-relaxed text-ink/70">
          These endpoints answer at <span className="font-mono">/api/hosted/&lt;slug&gt;</span> on this app and are listed
          as <strong>{HOSTED_BY_LABEL}</strong>.
        </p>
        {result.ok ? (
          <>
            <p className="mt-4 text-xs text-ink/60">
              {result.rows.length === 0
                ? "0 hosted endpoints registered"
                : `${result.rows.length} hosted endpoint${result.rows.length === 1 ? "" : "s"} registered`}
              {result.source === "file" ? " · read from a local registry file, not the production database" : ""}
            </p>
            <OperatorsView rows={result.rows} readAt={readAt} />
          </>
        ) : (
          <p className="mt-6 rounded-lg border border-amber-400/40 p-4 text-sm text-ink/80">{UNAVAILABLE[result.reason]}</p>
        )}
      </section>

      <section aria-labelledby="external-heading" className="mt-14">
        <h2 className="text-xl font-semibold tracking-tight" id="external-heading">
          Registered external endpoints
        </h2>
        <p className="mt-2 text-sm leading-relaxed text-ink/70">
          Sellers register their own 402 endpoint here: we record the URL, price, networks, payTo, tags and example
          request, and probe it once. The endpoint stays on the seller&rsquo;s server and{" "}
          <strong>no data flows through our proxy</strong>. Every row says{" "}
          <strong>registered, probed — not hosted</strong> or <strong>not probed</strong>; registration is not
          verification, and the probe line states what the endpoint answered on its date.
        </p>
        {external.ok ? (
          <>
            <p className="mt-4 text-xs text-ink/60">
              {external.rows.length === 0
                ? "0 external endpoints registered"
                : `${external.rows.length} external endpoint${external.rows.length === 1 ? "" : "s"} registered`}
              {external.source === "file" ? " · read from a local registry file, not the production database" : ""}
            </p>
            <ExternalEndpointsView rows={external.rows} readAt={readAt} />
          </>
        ) : (
          <p className="mt-6 rounded-lg border border-amber-400/40 p-4 text-sm text-ink/80">
            {EXTERNAL_UNAVAILABLE[external.reason]}
          </p>
        )}
        {!external.ok || external.rows.length > 0 ? (
          <p className="mt-4 text-sm">
            <Link className="underline" href="/mint/register">
              Register your own external endpoint
            </Link>
            .
          </p>
        ) : null}
      </section>

      <section className="mt-12 rounded-lg border border-white/10 p-4 text-sm leading-relaxed text-ink/70">
        <h2 className="text-base font-semibold text-ink">What is built, and what is not</h2>
        <ul className="mt-2 list-disc space-y-2 pl-5">
          <li>
            Each hosted endpoint answers at <span className="font-mono">/api/hosted/&lt;slug&gt;</span> on this app. It
            does not answer at <span className="font-mono">&lt;slug&gt;.402board.com</span> yet: that needs a Worker per
            slug, which this lane does not deploy.
          </li>
          <li>
            The 402 challenge is real: it carries the registered price, Base mainnet, and the registered payout address.
            Payment verification and settlement are delegated to the facilitator named by this deployment&rsquo;s{" "}
            <span className="font-mono">FACILITATOR_URL</span>; without one, a paid call is refused rather than answered.
          </li>
          <li>
            There is no account or ownership check. Anyone who knows a slug can re-register it. Do not route revenue to a
            slug you did not create until ownership is built.
          </li>
          <li>
            External rows are registered, probed and <strong>not hosted</strong>: the seller&rsquo;s own server answers
            the 402 and serves the data, so no data flows through our proxy. A probe is a dated observation of what the
            endpoint answered, not verification.
          </li>
        </ul>
        <p className="mt-3">
          <Link className="underline" href="/operators/new">
            Register a hosted endpoint
          </Link>
          .
        </p>
      </section>
    </main>
  );
}
