import type { Metadata } from "next";
import Link from "next/link";

import { RegisterEndpointForm } from "./RegisterEndpointForm";

export const metadata: Metadata = {
  title: "Register an x402 endpoint — PayStage",
  description:
    "Submit a seller endpoint (URL, name, price, chain) to the PayStage endpoint registry. Submissions are validated, queued as pending and reviewed by a human; only approved entries appear in the public crawlable JSON.",
  alternates: { canonical: "https://paystage.xyz/register" },
  robots: { index: true, follow: true },
};

/**
 * `/register` — the seller-facing half of #960.
 *
 * The page is deliberately plain: four fields, one POST, one queue row. It does not claim an account, ownership or
 * automatic listing. The public document is named on the page so a seller can check whether their entry was approved
 * rather than inferring it from a success message.
 */
export default function RegisterPage() {
  return (
    <main className="mx-auto max-w-2xl px-6 py-16">
      <h1 className="text-3xl font-bold tracking-tight">Register an x402 endpoint</h1>
      <p className="mt-3 text-sm leading-relaxed text-ink/70">
        Submit a seller endpoint and it is validated and queued as <strong>pending</strong>. A human reviews the
        queue; nothing you type is published automatically. Only approved entries are served in the public registry at{" "}
        <Link className="underline" href="/.well-known/paystage-endpoints.json">
          /.well-known/paystage-endpoints.json
        </Link>
        , which carries a <span className="font-mono">generatedAt</span>, a{" "}
        <span className="font-mono">count</span> and a schema pointer for directories to crawl.
      </p>
      <p className="mt-3 text-sm leading-relaxed text-ink/70">
        There is no account yet, so a submission is not a proof of ownership. Do not send payments to an endpoint
        until you have verified who operates it.
      </p>

      <RegisterEndpointForm />

      <p className="mt-8 text-xs leading-relaxed text-ink/50">
        Abuse controls: five submissions per source per minute, an 8 KB request body cap, an 80-character name cap, a
        200-character URL cap, https-only public hosts, a positive price with at most six decimal places, a CAIP-2
        chain id, and a duplicate check on host + path. None of those controls approves anything.
      </p>
    </main>
  );
}
