import type { Metadata } from "next";
import Link from "next/link";

import "../../landing.css";
import { HOSTED_BY_LABEL } from "@/lib/hosted-endpoints";
import { NewEndpointForm } from "./NewEndpointForm";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Register a hosted x402 endpoint — 402board",
  description:
    "Paste a slug, a price, a handler and a payout address. The endpoint is registered and listed as hosted by 402board; no Worker is deployed for it in this lane.",
  alternates: { canonical: "https://paystage.xyz/operators/new" },
  robots: { index: true, follow: true },
};

/**
 * `/operators/new` — the form half of the one click.
 *
 * It creates a registry row, not a deployment. The page says that plainly: the result is a 402 at
 * `/api/hosted/<slug>` on this app, and a listing labelled `hosted by 402board`. A per-slug Worker and a payout
 * dashboard are later work, not something this form pretends to have done.
 */
export default function NewOperatorPage() {
  return (
    <main className="mx-auto max-w-2xl px-6 py-16">
      <h1 className="text-3xl font-bold tracking-tight">Register a hosted x402 endpoint</h1>
      <p className="mt-3 text-sm leading-relaxed text-ink/70">
        Paste a slug, a price, a handler and the payout address the challenge should name. Submitting creates a row in
        the hosted-endpoint registry; it does not deploy a Worker. The endpoint answers at{" "}
        <span className="font-mono">/api/hosted/&lt;slug&gt;</span> on this app, and it is listed as{" "}
        <strong>{HOSTED_BY_LABEL}</strong> — because when a payment settles, 402board is the merchant of record for it.
      </p>
      <p className="mt-3 text-sm leading-relaxed text-ink/70">
        There is no account yet, so registration is not ownership. Read the{" "}
        <Link className="underline" href="/operators">
          hosted endpoint list
        </Link>{" "}
        before sending real payments to a slug.
      </p>

      <NewEndpointForm />
    </main>
  );
}
