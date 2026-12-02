"use client";

import { useState } from "react";

/**
 * The click: four fields, one POST, one row. No deploy, no account.
 *
 * The response is shown as the registry returned it — including `ownership: unverified` — instead of being reduced to
 * "saved!", because the missing ownership check is the most important fact about a freshly registered endpoint.
 */
interface RegisterResponse {
  ok?: boolean;
  endpoint?: { slug: string };
  errors?: string[];
  ownership?: string;
}

const FIELD = "mt-1 w-full rounded border border-white/15 bg-black/30 px-3 py-2 text-sm text-ink outline-none focus:border-cyan-400/60";
const LABEL = "block text-sm font-medium text-ink/80";

export function NewEndpointForm() {
  const [slug, setSlug] = useState("");
  const [price, setPrice] = useState("0.01");
  const [handler, setHandler] = useState("echo");
  const [fetchUrl, setFetchUrl] = useState("");
  const [payTo, setPayTo] = useState("");
  const [busy, setBusy] = useState(false);
  const [errors, setErrors] = useState<string[]>([]);
  const [result, setResult] = useState<RegisterResponse | null>(null);

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setErrors([]);
    setResult(null);
    const chosen = handler === "fetch" ? `fetch:${fetchUrl.trim()}` : handler;
    try {
      const response = await fetch("/api/hosted", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ slug, price, handler: chosen, payTo }),
      });
      const payload = (await response.json()) as RegisterResponse;
      if (!response.ok || !payload.ok) {
        setErrors(payload.errors ?? ["the registry did not accept this row"]);
        return;
      }
      setResult(payload);
    } catch {
      setErrors(["the request did not reach the registry"]);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="mt-8 space-y-5" onSubmit={submit}>
      <div>
        <label className={LABEL} htmlFor="slug">
          Slug
        </label>
        <input
          className={FIELD}
          id="slug"
          name="slug"
          placeholder="weather-now"
          autoComplete="off"
          value={slug}
          onChange={(event) => setSlug(event.target.value)}
          required
        />
        <p className="mt-1 text-xs text-ink/60">
          Lowercase letters, digits and hyphens; 3–40 characters. The endpoint answers at{" "}
          <span className="font-mono">/api/hosted/&lt;slug&gt;</span>.
        </p>
      </div>

      <div>
        <label className={LABEL} htmlFor="price">
          Price in USDC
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
        <p className="mt-1 text-xs text-ink/60">Between $0.000001 and $10,000, up to 6 decimal places.</p>
      </div>

      <div>
        <label className={LABEL} htmlFor="handler">
          Handler
        </label>
        <select
          className={FIELD}
          id="handler"
          name="handler"
          value={handler}
          onChange={(event) => setHandler(event.target.value)}
        >
          <option value="echo">echo — returns the request</option>
          <option value="json">json — returns a fixed JSON document</option>
          <option value="sha256">sha256 — returns a digest of the request</option>
          <option value="fetch">fetch — fetches an https URL</option>
        </select>
      </div>

      {handler === "fetch" ? (
        <div>
          <label className={LABEL} htmlFor="fetchUrl">
            URL to fetch
          </label>
          <input
            className={FIELD}
            id="fetchUrl"
            name="fetchUrl"
            placeholder="https://example.com/data.json"
            value={fetchUrl}
            onChange={(event) => setFetchUrl(event.target.value)}
            required
          />
          <p className="mt-1 text-xs text-ink/60">
            https only; localhost and private or link-local addresses are refused. Redirects are not followed.
          </p>
        </div>
      ) : null}

      <div>
        <label className={LABEL} htmlFor="payTo">
          Payout address
        </label>
        <input
          className={FIELD}
          id="payTo"
          name="payTo"
          placeholder="0x…"
          autoComplete="off"
          spellCheck={false}
          value={payTo}
          onChange={(event) => setPayTo(event.target.value)}
          required
        />
        <p className="mt-1 text-xs text-ink/60">
          The address the 402 names as <span className="font-mono">payTo</span>. It must be a Base address you control.
        </p>
      </div>

      <button
        className="rounded bg-cyan-400 px-4 py-2 text-sm font-semibold text-black disabled:opacity-50"
        type="submit"
        disabled={busy}
      >
        {busy ? "Registering…" : "Register hosted endpoint"}
      </button>

      {errors.length > 0 ? (
        <div className="rounded border border-red-400/40 p-3 text-sm text-red-200" role="alert">
          <ul className="list-disc space-y-1 pl-5">
            {errors.map((error) => (
              <li key={error}>{error}</li>
            ))}
          </ul>
        </div>
      ) : null}

      {result?.endpoint ? (
        <div className="rounded border border-cyan-400/40 p-3 text-sm text-ink/80" role="status">
          <p>
            Registered <span className="font-mono">{result.endpoint.slug}</span>. Challenge:{" "}
            <a className="underline" href={`/api/hosted/${result.endpoint.slug}`}>
              /api/hosted/{result.endpoint.slug}
            </a>
            .
          </p>
          {result.ownership ? <p className="mt-2 text-xs text-amber-200">{result.ownership}</p> : null}
        </div>
      ) : null}
    </form>
  );
}
