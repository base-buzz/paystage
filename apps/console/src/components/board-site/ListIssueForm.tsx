"use client";

import { useMemo, useState } from "react";
import { BOARD_SITE } from "@/lib/board-site";

/**
 * `/list`'s three fields, turned into a pre-filled GitHub issue.
 *
 * There is no backend and no POST: the submit control is an anchor to the issue form with the field ids the committed
 * template declares (`origin`, `payee`, `category`, `evidence`). With JavaScript off the same link is still on the page
 * and opens the blank template, so the CTA never depends on this component to work.
 */
export function ListIssueForm() {
  const [origin, setOrigin] = useState("");
  const [payee, setPayee] = useState("");
  const [category, setCategory] = useState("");
  const [evidence, setEvidence] = useState("");
  const [submitted, setSubmitted] = useState(false);

  const href = useMemo(() => {
    const url = new URL(BOARD_SITE.issueTemplate);
    const title = origin.trim() ? `[board] list: ${origin.trim()}` : "[board] list: <origin>";
    url.searchParams.set("title", title);
    if (origin.trim()) url.searchParams.set("origin", origin.trim());
    if (payee.trim()) url.searchParams.set("payee", payee.trim());
    if (category.trim()) url.searchParams.set("category", category.trim());
    if (evidence.trim()) url.searchParams.set("evidence", evidence.trim());
    return url.toString();
  }, [origin, payee, category, evidence]);

  return (
    <form
      className="bs-form"
      onSubmit={(event) => {
        event.preventDefault();
        setSubmitted(true);
        window.open(href, "_blank", "noopener,noreferrer");
      }}
    >
      <div className="bs-field">
        <label htmlFor="origin">Origin</label>
        <span className="bs-hint">The https origin that serves your x402 resources. Required.</span>
        <input
          id="origin"
          name="origin"
          type="url"
          inputMode="url"
          placeholder="https://api.example.com"
          required
          value={origin}
          onChange={(event) => setOrigin(event.target.value)}
        />
      </div>

      <div className="bs-field">
        <label htmlFor="payee">Payee address (optional)</label>
        <span className="bs-hint">The Base mainnet address that receives your payments. Leave blank if your catalogue advertises it.</span>
        <input
          id="payee"
          name="payee"
          type="text"
          inputMode="text"
          placeholder="0x…"
          value={payee}
          onChange={(event) => setPayee(event.target.value)}
        />
      </div>

      <div className="bs-field">
        <label htmlFor="category">What do you sell, in one line?</label>
        <span className="bs-hint">One sentence is enough. It is shown beside your row, not used as a ranking signal.</span>
        <input
          id="category"
          name="category"
          type="text"
          placeholder="Weather observations for agritech, per call"
          required
          value={category}
          onChange={(event) => setCategory(event.target.value)}
        />
      </div>

      <div className="bs-field">
        <label htmlFor="evidence">One real settlement (optional, fastest)</label>
        <span className="bs-hint">A transaction hash that paid your payee, so attribution can be checked immediately.</span>
        <input
          id="evidence"
          name="evidence"
          type="text"
          placeholder="0x…"
          value={evidence}
          onChange={(event) => setEvidence(event.target.value)}
        />
      </div>

      <button className="bs-submit" type="submit">
        Open the pre-filled issue on GitHub
      </button>
      <p className="bs-hint" role="status">
        {submitted
          ? "The issue opened in a new tab. If it did not, use the direct link on this page — nothing was sent to a server here."
          : "This opens GitHub in a new tab. Nothing is submitted until you press Create on GitHub."}
      </p>
      <p className="bs-hint">
        No JavaScript? Use the direct link: <a href={BOARD_SITE.issueTemplate}>list-a-project.yml</a>.
      </p>
    </form>
  );
}
