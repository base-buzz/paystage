"use client";

import { useState } from "react";

import { REPORT_CATEGORIES, REPORT_CATEGORY_LABELS, type ReportCategory } from "@/lib/mint/report";

const FIELD =
  "mt-2 w-full rounded-lg border border-[color:var(--lp-line)] bg-transparent px-4 py-3 text-sm text-ink placeholder:text-ink/45 outline-none focus:border-[color:var(--lp-mint)]";
const CARD = "rounded-xl border border-[color:var(--lp-line)] bg-[color:var(--lp-surface)] p-5";

interface Submitted {
  id: string;
  queue: string;
  category: ReportCategory;
  responseTime: string;
  responseDueAt: string;
}

export function ReportForm() {
  const [endpoint, setEndpoint] = useState("");
  const [category, setCategory] = useState<ReportCategory>("illegal-content");
  const [detail, setDetail] = useState("");
  const [reporterContact, setReporterContact] = useState("");
  const [contentHash, setContentHash] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [submitted, setSubmitted] = useState<Submitted | null>(null);

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    setSubmitted(null);
    try {
      const response = await fetch("/api/mint/report", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          endpoint,
          category,
          detail,
          reporterContact: reporterContact || undefined,
          contentHash: contentHash || undefined,
        }),
      });
      const payload = (await response.json()) as
        | ({ ok: true } & Submitted)
        | { ok: false; errors?: string[]; detail?: string };
      if (!response.ok || !payload.ok) {
        const message =
          "detail" in payload && payload.detail
            ? payload.detail
            : "errors" in payload && payload.errors
              ? payload.errors.join("; ")
              : "the report was not accepted";
        setError(message);
        return;
      }
      setSubmitted({
        id: payload.id,
        queue: payload.queue,
        category: payload.category,
        responseTime: payload.responseTime,
        responseDueAt: payload.responseDueAt,
      });
    } catch {
      setError("the report did not reach the server; use the fallback mailbox on the policy page");
    } finally {
      setBusy(false);
    }
  }

  if (submitted) {
    return (
      <section className={CARD} aria-labelledby="report-received">
        <h2 className="text-base font-semibold text-ink" id="report-received">
          Report received
        </h2>
        <dl className="mt-4 grid gap-x-6 gap-y-3 text-sm sm:grid-cols-[10rem_1fr]">
          <dt className="text-ink/55">Queue</dt>
          <dd className="font-mono text-ink/85">{submitted.queue}</dd>
          <dt className="text-ink/55">Report id</dt>
          <dd className="break-all font-mono text-ink/85">{submitted.id}</dd>
          <dt className="text-ink/55">Category</dt>
          <dd className="text-ink/85">{REPORT_CATEGORY_LABELS[submitted.category]}</dd>
          <dt className="text-ink/55">Response time</dt>
          <dd className="text-ink/85">
            first response within <strong>{submitted.responseTime}</strong>
          </dd>
          <dt className="text-ink/55">Due at</dt>
          <dd className="break-all font-mono text-ink/85">{submitted.responseDueAt}</dd>
        </dl>
        <p className="mt-4 text-xs leading-relaxed text-ink/55">
          The report is in the named queue with that due time. Keep the report id for any follow-up.
        </p>
      </section>
    );
  }

  return (
    <form className={`mt-8 max-w-2xl space-y-5 ${CARD}`} onSubmit={submit}>
      <div>
        <label className="block text-sm font-medium text-ink/80" htmlFor="report-endpoint">
          Endpoint
        </label>
        <input
          className={FIELD}
          id="report-endpoint"
          name="endpoint"
          type="text"
          required
          maxLength={500}
          placeholder="mint-16d26ba8, https://mint402.xyz/api/hosted/mint-16d26ba8, or a receipt URL"
          value={endpoint}
          onChange={(event) => setEndpoint(event.target.value)}
        />
        <p className="mt-1 text-xs leading-relaxed text-ink/50">
          The one hosted endpoint the report is about. A report never suspends another endpoint or a host pattern.
        </p>
      </div>

      <div>
        <label className="block text-sm font-medium text-ink/80" htmlFor="report-category">
          Category
        </label>
        <select
          className={FIELD}
          id="report-category"
          name="category"
          value={category}
          onChange={(event) => setCategory(event.target.value as ReportCategory)}
        >
          {REPORT_CATEGORIES.map((value) => (
            <option key={value} value={value}>
              {REPORT_CATEGORY_LABELS[value]}
            </option>
          ))}
        </select>
      </div>

      <div>
        <label className="block text-sm font-medium text-ink/80" htmlFor="report-detail">
          What is the report about?
        </label>
        <textarea
          className={FIELD}
          id="report-detail"
          name="detail"
          required
          maxLength={4000}
          rows={5}
          placeholder="Name the URL, the specific problem and what you want checked. Do not paste illegal material itself; describe it and give the link or hash."
          value={detail}
          onChange={(event) => setDetail(event.target.value)}
        />
      </div>

      <div>
        <label className="block text-sm font-medium text-ink/80" htmlFor="report-contact">
          Contact for follow-up <span className="font-normal text-ink/45">(optional)</span>
        </label>
        <input
          className={FIELD}
          id="report-contact"
          name="reporterContact"
          type="text"
          maxLength={500}
          placeholder="An email or a URL where we can reach you"
          value={reporterContact}
          onChange={(event) => setReporterContact(event.target.value)}
        />
      </div>

      <div>
        <label className="block text-sm font-medium text-ink/80" htmlFor="report-hash">
          SHA-256 of known abuse material <span className="font-normal text-ink/45">(optional)</span>
        </label>
        <input
          className={FIELD}
          id="report-hash"
          name="contentHash"
          type="text"
          maxLength={64}
          spellCheck={false}
          placeholder="64 hex characters"
          value={contentHash}
          onChange={(event) => setContentHash(event.target.value)}
        />
        <p className="mt-1 text-xs leading-relaxed text-ink/50">
          Supplied for hash comparison against known abuse material. We do not ask a model to judge content.
        </p>
      </div>

      {error ? (
        <p className="rounded-lg border border-amber-500/40 bg-amber-500/5 p-4 text-sm text-ink/80" role="alert">
          {error}
        </p>
      ) : null}

      <button className="lp-btn lp-btn-primary h-12 px-6" type="submit" disabled={busy}>
        {busy ? "Sending report…" : "Send report"}
      </button>
    </form>
  );
}
