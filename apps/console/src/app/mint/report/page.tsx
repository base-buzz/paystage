import type { Metadata } from "next";
import Link from "next/link";

import "../../landing.css";
import {
  ABUSE_FALLBACK_EMAIL,
  ABUSE_QUEUE_NAME,
  ILLEGAL_CONTENT_DECIDER,
  REPORT_CATEGORIES,
  REPORT_CATEGORY_LABELS,
  responseTimeTextFor,
} from "@/lib/mint/report";

import { ReportForm } from "./ReportForm";

export const metadata: Metadata = {
  title: "Report an endpoint — mint402",
  description:
    "Report a mint402 hosted endpoint to the named abuse queue. Illegal-content reports get a first response within 4 hours from a named human; other reports within 3 days.",
  alternates: { canonical: "https://mint402.xyz/report" },
};

/**
 * `/mint/report` (and `/report` on mint402.xyz) — the public form behind the published illegal-content path (#1258).
 * The queue name and the response windows are read from the same constants the API writes and the policy page prints.
 */
export default function MintReportPage() {
  return (
    <main className="lp">
      <div className="lp-wrap" style={{ paddingTop: 72, paddingBottom: 96 }}>
        <p className="lp-eyebrow">MINT402 · REPORT AN ENDPOINT</p>
        <h1 className="lp-h1" style={{ maxWidth: "24ch" }}>
          Report one endpoint.
        </h1>
        <p className="lp-lede" style={{ maxWidth: "60ch" }}>
          A report names one hosted endpoint and goes to the named queue{" "}
          <code className="font-mono text-ink/80">{ABUSE_QUEUE_NAME}</code>. Illegal content is the one case where we
          stop an endpoint rather than let the market decide; {ILLEGAL_CONTENT_DECIDER} makes that decision.
        </p>

        <dl className="mt-6 grid max-w-2xl gap-x-6 gap-y-2 text-sm sm:grid-cols-[14rem_1fr]">
          {REPORT_CATEGORIES.map((category) => (
            <div className="contents" key={category}>
              <dt className="text-ink/55">{REPORT_CATEGORY_LABELS[category]}</dt>
              <dd className="text-ink/80">
                first response within <strong>{responseTimeTextFor(category)}</strong>
              </dd>
            </div>
          ))}
        </dl>

        <ReportForm />

        <section className="mt-10 max-w-2xl border-t border-[color:var(--lp-line)] pt-6 text-xs leading-relaxed text-ink/55">
          <p>
            If the queue store cannot be reached, the form says so and names the fallback mailbox{" "}
            <a className="underline" href={`mailto:${ABUSE_FALLBACK_EMAIL}`}>
              {ABUSE_FALLBACK_EMAIL}
            </a>
            . Do not send illegal material itself — send the URL, a description and a hash when you have one. A report
            about data quality is not a report to this queue: quality is the market&rsquo;s job.
          </p>
          <p className="mt-3">
            <Link className="underline" href="/mint/policy">
              What mint402 does and does not verify
            </Link>{" "}
            ·{" "}
            <Link className="underline" href="/mint">
              mint an endpoint
            </Link>
          </p>
        </section>
      </div>
    </main>
  );
}
