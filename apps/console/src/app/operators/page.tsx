import type { Metadata } from "next";
import Link from "next/link";

import "../landing.css";

import { HOSTED_BY_LABEL } from "@/lib/hosted-endpoints";
import { listHostedEndpoints } from "@/lib/hosted-registry";
import { OperatorsView } from "./OperatorsView";

export const dynamic = "force-dynamic";
export const revalidate = 0;

export const metadata: Metadata = {
  title: "Hosted x402 endpoints — 402board",
  description:
    "Endpoints hosted by 402board: a registered slug, a price, a handler and a payout address behind a real x402 402 challenge. Every listing says hosted by 402board because 402board is the merchant of record for the settlement.",
  alternates: { canonical: "https://paystage.xyz/operators" },
  robots: { index: true, follow: true },
};

const UNAVAILABLE: Record<"not_configured" | "unreadable", string> = {
  not_configured:
    "The hosted-endpoint registry is not configured on this deployment, so this page cannot say whether any endpoints exist.",
  unreadable:
    "The hosted-endpoint registry could not be read just now, so this page cannot say whether any endpoints exist. That is a failure on our side, not an empty list.",
};

/**
 * `/operators` — the public list of hosted endpoints.
 *
 * The page states the two things a visitor cannot infer: **who the counterparty is** (`hosted by 402board` on every
 * row, because we settle the payment and are the merchant of record for it), and **what is not built yet** (a slug
 * answers at this app's `/api/hosted/<slug>`, not at `<slug>.402board.com`; there is no ownership check and no
 * account). An empty registry and an unreadable one render differently.
 */
export default async function OperatorsPage() {
  const result = await listHostedEndpoints();

  return (
    <main className="mx-auto max-w-4xl px-6 py-16">
      <h1 className="text-3xl font-bold tracking-tight">Hosted x402 endpoints</h1>
      <p className="mt-3 text-sm leading-relaxed text-ink/70">
        402board hosts the 402 challenge and lists the endpoint for you. A visitor registers a slug, a price, a handler
        and a payout address; the endpoint answers with a real x402 challenge and, when a payment settles, with the
        handler&rsquo;s output.
      </p>
      <p className="mt-3 text-sm leading-relaxed text-ink/70">
        Every listing below says <strong>{HOSTED_BY_LABEL}</strong>. That is not a byline: when a payment to a hosted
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

      {result.ok ? (
        <>
          <p className="mt-6 text-xs text-ink/60">
            {result.rows.length === 0
              ? "0 hosted endpoints registered"
              : `${result.rows.length} hosted endpoint${result.rows.length === 1 ? "" : "s"} registered`}
            {result.source === "file" ? " · read from a local registry file, not the production database" : ""}
          </p>
          <OperatorsView rows={result.rows} />
        </>
      ) : (
        <p className="mt-8 rounded-lg border border-amber-400/40 p-4 text-sm text-ink/80">{UNAVAILABLE[result.reason]}</p>
      )}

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
