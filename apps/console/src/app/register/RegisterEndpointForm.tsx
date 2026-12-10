"use client";

import { useState } from "react";

/**
 * #960: the form half of the reviewed endpoint registry.
 *
 * On success the panel says **pending** and repeats that nothing is published automatically. That sentence is the
 * product decision, not a status toast: the public JSON only serves entries a human has approved, so a submitter who
 * reads "saved!" and assumes a listing would be wrong about the only thing that matters to them.
 */
interface ProblemBody {
  title?: string;
  detail?: string;
  error?: string;
  fix?: string;
  field?: string;
}

interface PendingBody {
  ok: true;
  status: "pending";
  id: string;
  meaning: string;
}

const FIELD =
  "mt-1 w-full rounded border border-white/15 bg-black/30 px-3 py-2 text-sm text-ink outline-none focus:border-cyan-400/60";
const LABEL = "block text-sm font-medium text-ink/80";
const HINT = "mt-1 text-xs text-ink/60";

export function RegisterEndpointForm() {
  const [url, setUrl] = useState("");
  const [name, setName] = useState("");
  const [price, setPrice] = useState("0.01");
  const [chain, setChain] = useState("eip155:8453");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<ProblemBody | null>(null);
  const [pending, setPending] = useState<PendingBody | null>(null);

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setProblem(null);
    setPending(null);
    try {
      const response = await fetch("/api/endpoints/submit", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ url, name, price, chain }),
      });
      const payload = (await response.json()) as PendingBody | ProblemBody;
      if (!response.ok || !("status" in payload) || payload.status !== "pending") {
        setProblem(payload as ProblemBody);
        return;
      }
      setPending(payload);
    } catch {
      setProblem({ title: "The request did not reach the registry", detail: "Check the connection and try once more." });
    } finally {
      setBusy(false);
    }
  }

  if (pending) {
    return (
      <div className="mt-8 rounded border border-cyan-400/40 bg-cyan-400/5 p-6">
        <h2 className="text-lg font-semibold">Submitted — status: pending</h2>
        <p className="mt-2 text-sm leading-relaxed text-ink/75">{pending.meaning}</p>
        <p className="mt-3 text-sm text-ink/60">
          Reference <span className="font-mono text-xs">{pending.id}</span>. A human reviews the queue; approval is
          not automatic and no request can set it.
        </p>
        <p className="mt-3 text-sm text-ink/60">
          The public document is{" "}
          <a className="underline" href="/.well-known/paystage-endpoints.json">
            /.well-known/paystage-endpoints.json
          </a>
          . Until an entry is approved there, it does not appear anywhere a directory can read.
        </p>
        <button
          className="mt-5 rounded border border-white/20 px-4 py-2 text-sm text-ink/80"
          type="button"
          onClick={() => setPending(null)}
        >
          Submit another endpoint
        </button>
      </div>
    );
  }

  return (
    <form className="mt-8 space-y-5" onSubmit={submit}>
      <div>
        <label className={LABEL} htmlFor="url">
          Endpoint URL
        </label>
        <input
          className={FIELD}
          id="url"
          name="url"
          type="url"
          inputMode="url"
          autoComplete="off"
          spellCheck={false}
          placeholder="https://seller.example/api/weather"
          value={url}
          onChange={(event) => setUrl(event.target.value)}
          required
        />
        <p className={HINT}>
          https only. Public hosts only: localhost, 127., 10., 192.168., 169.254. and ::1 are refused, as are
          credentials in the URL.
        </p>
      </div>

      <div>
        <label className={LABEL} htmlFor="name">
          Name
        </label>
        <input
          className={FIELD}
          id="name"
          name="name"
          autoComplete="off"
          maxLength={80}
          placeholder="Weather Now"
          value={name}
          onChange={(event) => setName(event.target.value)}
          required
        />
        <p className={HINT}>Up to 80 characters. Shown in the public registry after approval.</p>
      </div>

      <div>
        <label className={LABEL} htmlFor="price">
          Price per call (USDC)
        </label>
        <input
          className={FIELD}
          id="price"
          name="price"
          inputMode="decimal"
          placeholder="0.01"
          value={price}
          onChange={(event) => setPrice(event.target.value)}
          required
        />
        <p className={HINT}>A positive decimal with at most 6 decimal places, e.g. 0.01 or 0.000001.</p>
      </div>

      <div>
        <label className={LABEL} htmlFor="chain">
          Chain (CAIP-2)
        </label>
        <input
          className={FIELD}
          id="chain"
          name="chain"
          autoComplete="off"
          spellCheck={false}
          placeholder="eip155:8453"
          value={chain}
          onChange={(event) => setChain(event.target.value)}
          required
        />
        <p className={HINT}>
          CAIP-2, e.g. <span className="font-mono">eip155:8453</span> for Base or{" "}
          <span className="font-mono">eip155:84532</span> for Base Sepolia.
        </p>
      </div>

      {problem ? (
        <div className="rounded border border-red-400/40 bg-red-400/5 p-4 text-sm" role="alert">
          <p className="font-semibold">{problem.title ?? "The submission was refused"}</p>
          {problem.detail ? <p className="mt-1 text-ink/75">{problem.detail}</p> : null}
          {problem.fix ? <p className="mt-1 text-ink/60">{problem.fix}</p> : null}
        </div>
      ) : null}

      <button
        className="rounded bg-cyan-400 px-4 py-2 text-sm font-semibold text-black disabled:opacity-50"
        type="submit"
        disabled={busy}
      >
        {busy ? "Submitting…" : "Submit for review"}
      </button>
    </form>
  );
}
