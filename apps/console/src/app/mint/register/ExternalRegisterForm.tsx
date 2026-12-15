"use client";

import { useState } from "react";

import { EXTERNAL_METHODS, type ExternalMethod } from "@/lib/mint/external";
import type { X402RouteDraft } from "@/lib/mint/external-import";
import { KNOWN_NETWORKS, normaliseNetwork } from "@/lib/x402-networks";

const FIELD =
  "mt-2 w-full rounded-lg border border-[color:var(--lp-line)] bg-transparent px-4 py-3 text-base text-ink placeholder:text-ink/60 outline-none focus:border-[color:var(--lp-mint)]";
const LABEL = "block text-sm font-medium text-ink/80";
const CARD = "rounded-xl border border-[color:var(--lp-line)] bg-[color:var(--lp-surface)] p-5";

interface RegisterResponse {
  ok?: boolean;
  endpoint?: {
    slug: string;
    service_name: string | null;
    endpoint_url: string;
    example_url: string;
    price_micro_usd: number;
    pay_to: string;
    networks: string[];
    tags: string[];
    probe_status: number | null;
  };
  listingUrl?: string;
  label?: string;
  probe?: { sentence?: string };
  errors?: string[];
  detail?: string;
}

interface ImportResponse {
  ok?: boolean;
  sourceUrl?: string;
  route?: X402RouteDraft;
  routes?: X402RouteDraft[];
  detail?: string;
}

function errorLines(payload: { errors?: string[]; detail?: string }, fallback: string): string[] {
  if (payload.errors && payload.errors.length > 0) return payload.errors;
  if (payload.detail) return [payload.detail];
  return [fallback];
}

export function ExternalRegisterForm() {
  const [importUrl, setImportUrl] = useState("");
  const [importBusy, setImportBusy] = useState(false);
  const [importError, setImportError] = useState<string | null>(null);
  const [importRoutes, setImportRoutes] = useState<X402RouteDraft[]>([]);
  const [importIndex, setImportIndex] = useState(0);
  const [importSource, setImportSource] = useState<string | null>(null);

  const [serviceName, setServiceName] = useState("");
  const [endpointUrl, setEndpointUrl] = useState("");
  const [method, setMethod] = useState<ExternalMethod>("GET");
  const [price, setPrice] = useState("");
  const [networks, setNetworks] = useState<string[]>(["eip155:8453"]);
  const [payTo, setPayTo] = useState("");
  const [description, setDescription] = useState("");
  const [exampleUrl, setExampleUrl] = useState("");
  const [tags, setTags] = useState("");
  const [parameters, setParameters] = useState("");
  const [responseFormat, setResponseFormat] = useState("");
  const [responseExample, setResponseExample] = useState("");
  const [rateLimit, setRateLimit] = useState("");

  const [busy, setBusy] = useState(false);
  const [errors, setErrors] = useState<string[]>([]);
  const [result, setResult] = useState<RegisterResponse | null>(null);

  function applyDraft(draft: X402RouteDraft) {
    setServiceName(draft.serviceName ?? "");
    setEndpointUrl(draft.endpointUrl);
    setMethod(
      (EXTERNAL_METHODS as readonly string[]).includes(draft.method) ? (draft.method as ExternalMethod) : "GET",
    );
    setPrice(draft.price ?? "");
    const normalised = draft.networks
      .map((network) => normaliseNetwork(network))
      .filter((network): network is string => network !== null);
    setNetworks(normalised.length > 0 ? normalised : ["eip155:8453"]);
    setPayTo(draft.payTo ?? "");
    setDescription(draft.description ?? "");
    setExampleUrl(draft.exampleUrl ?? "");
    setTags(draft.tags.join(", "));
    setParameters(draft.parameters ?? "");
    setResponseFormat(draft.responseFormat ?? "");
    setResponseExample(draft.responseExample ?? "");
    setRateLimit(draft.rateLimit ?? "");
    setErrors([]);
    setResult(null);
  }

  async function importRoute(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!importUrl.trim()) {
      setImportError("Paste an x402.json URL or a domain first.");
      return;
    }
    setImportBusy(true);
    setImportError(null);
    try {
      const response = await fetch("/api/mint/import", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ url: importUrl }),
      });
      const payload = (await response.json()) as ImportResponse;
      const routes = payload.routes ?? (payload.route ? [payload.route] : []);
      if (!response.ok || !payload.ok || routes.length === 0) {
        setImportError(payload.detail ?? "the x402.json document could not be imported");
        return;
      }
      setImportRoutes(routes);
      setImportIndex(0);
      setImportSource(payload.sourceUrl ?? importUrl);
      applyDraft(routes[0]);
    } catch {
      setImportError("the request did not reach the importer");
    } finally {
      setImportBusy(false);
    }
  }

  function chooseImportedRoute(index: number) {
    setImportIndex(index);
    const draft = importRoutes[index];
    if (draft) applyDraft(draft);
  }

  function toggleNetwork(network: string) {
    setNetworks((current) =>
      current.includes(network) ? current.filter((entry) => entry !== network) : [...current, network],
    );
  }

  async function register(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setErrors([]);
    setResult(null);
    try {
      const response = await fetch("/api/mint/register", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          serviceName,
          endpointUrl,
          method,
          price,
          networks,
          payTo,
          description,
          tags,
          exampleUrl,
          parameters,
          responseFormat,
          responseExample,
          rateLimit,
          sourceUrl: importSource ?? undefined,
        }),
      });
      const payload = (await response.json()) as RegisterResponse;
      if (!response.ok || !payload.ok) {
        setErrors(errorLines(payload, "the registration was not accepted"));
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
    <div className="mt-10 space-y-8">
      <form className="max-w-3xl" onSubmit={importRoute} aria-labelledby="import-heading">
        <div className={CARD}>
          <p className="lp-eyebrow">OPTIONAL</p>
          <h2 className="mt-1 text-base font-semibold text-ink" id="import-heading">
            Import an x402.json first
          </h2>
          <p className="mt-2 text-sm leading-relaxed text-ink/65">
            Paste a URL to your <span className="font-mono">x402.json</span>, or just your domain and we will try{" "}
            <span className="font-mono">/.well-known/x402.json</span> and <span className="font-mono">/x402.json</span>.
            The importer only reads the manifest and prefills this form; nothing is saved until you register.
          </p>
          <label className={LABEL} htmlFor="import-url">
            x402.json URL or domain
          </label>
          <div className="flex flex-col gap-2 sm:flex-row sm:items-start">
            <input
              className={FIELD}
              id="import-url"
              name="importUrl"
              type="text"
              inputMode="url"
              autoComplete="off"
              spellCheck={false}
              placeholder="https://example.com/x402.json"
              value={importUrl}
              onChange={(event) => setImportUrl(event.target.value)}
            />
            <button
              className="lp-btn lp-btn-ghost mt-2 h-12 shrink-0 px-5"
              style={{ height: 50 }}
              type="submit"
              disabled={importBusy}
            >
              {importBusy ? "Importing…" : "Prefill from x402.json"}
            </button>
          </div>
          {importError ? (
            <p className="mt-3 rounded-lg border border-amber-500/40 bg-amber-500/5 p-3 text-sm text-ink/80" role="alert">
              {importError}
            </p>
          ) : null}
          {importRoutes.length > 0 ? (
            <div className="mt-4">
              <p className="text-xs leading-relaxed text-ink/65" role="status">
                Prefilled from <span className="break-all font-mono">{importSource}</span> — {importRoutes.length} route
                {importRoutes.length === 1 ? "" : "s"} found. Review the fields below before registering.
              </p>
              {importRoutes.length > 1 ? (
                <div className="mt-3">
                  <label className={LABEL} htmlFor="import-route">
                    Route from the manifest
                  </label>
                  <select
                    className={FIELD}
                    id="import-route"
                    value={importIndex}
                    onChange={(event) => chooseImportedRoute(Number(event.target.value))}
                  >
                    {importRoutes.map((route, index) => (
                      <option key={`${route.method}-${route.endpointUrl}-${index}`} value={index}>
                        {route.method} {route.endpointUrl}
                      </option>
                    ))}
                  </select>
                </div>
              ) : null}
            </div>
          ) : null}
        </div>
      </form>

      <form className="max-w-3xl" onSubmit={register} aria-labelledby="register-heading">
        <div className={CARD}>
          <h2 className="text-base font-semibold text-ink" id="register-heading">
            The endpoint you are registering
          </h2>

          <div className="mt-5 grid gap-5 sm:grid-cols-2">
            <div>
              <label className={LABEL} htmlFor="service-name">
                Service name
              </label>
              <input
                className={FIELD}
                id="service-name"
                name="serviceName"
                autoComplete="off"
                placeholder="Example Data API"
                value={serviceName}
                onChange={(event) => setServiceName(event.target.value)}
              />
            </div>
            <div>
              <label className={LABEL} htmlFor="method">
                Method
              </label>
              <select
                className={FIELD}
                id="method"
                name="method"
                value={method}
                onChange={(event) => setMethod(event.target.value as ExternalMethod)}
              >
                {EXTERNAL_METHODS.map((entry) => (
                  <option key={entry} value={entry}>
                    {entry}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="mt-5">
            <label className={LABEL} htmlFor="endpoint-url">
              Endpoint URL
            </label>
            <input
              className={FIELD}
              id="endpoint-url"
              name="endpointUrl"
              type="url"
              inputMode="url"
              autoComplete="off"
              spellCheck={false}
              placeholder="https://example.com/api/{id}"
              value={endpointUrl}
              onChange={(event) => setEndpointUrl(event.target.value)}
              required
            />
            <p className="mt-1 text-xs leading-relaxed text-ink/55">
              The URL on your server that answers the 402. Use <span className="font-mono">{"{param}"}</span> for path
              parameters; the example request URL below is what we probe.
            </p>
          </div>

          <div className="mt-5 grid gap-5 sm:grid-cols-2">
            <div>
              <label className={LABEL} htmlFor="price">
                Price in USDC per call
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
              <p className="mt-1 text-xs leading-relaxed text-ink/55">Your price, between $0.000001 and $10,000.</p>
            </div>
            <div>
              <label className={LABEL} htmlFor="pay-to">
                payTo address
              </label>
              <input
                className={FIELD}
                id="pay-to"
                name="payTo"
                autoComplete="off"
                spellCheck={false}
                placeholder="0x… or Solana address"
                value={payTo}
                onChange={(event) => setPayTo(event.target.value)}
                required
              />
              <p className="mt-1 text-xs leading-relaxed text-ink/55">
                Your own receiving address, not ours. A single address must match the selected chain family.
              </p>
            </div>
          </div>

          <fieldset className="mt-5">
            <legend className={LABEL}>Networks you accept</legend>
            <div className="mt-2 grid gap-x-4 gap-y-3 rounded-lg border border-[color:var(--lp-line)] p-4 sm:grid-cols-2">
              {KNOWN_NETWORKS.map((network) => (
                <label className="flex min-w-0 cursor-pointer items-start gap-2 text-sm" key={network.id}>
                  <input
                    checked={networks.includes(network.id)}
                    className="mt-0.5 shrink-0"
                    name="networks"
                    onChange={() => toggleNetwork(network.id)}
                    type="checkbox"
                    value={network.id}
                  />
                  <span className="min-w-0 flex-1">
                    <span className="block font-medium text-ink">{network.label}</span>
                    <span className="block break-all font-mono text-[10px] leading-4 text-ink/60 sm:text-xs sm:leading-relaxed">
                      {network.id}
                    </span>
                  </span>
                </label>
              ))}
            </div>
          </fieldset>

          <div className="mt-5">
            <label className={LABEL} htmlFor="description">
              Description
            </label>
            <textarea
              className={`${FIELD} resize-none`}
              id="description"
              name="description"
              rows={3}
              placeholder="What the endpoint returns and who it is for."
              value={description}
              onChange={(event) => setDescription(event.target.value)}
            />
          </div>

          <div className="mt-5">
            <label className={LABEL} htmlFor="example-url">
              Example request URL
            </label>
            <input
              className={FIELD}
              id="example-url"
              name="exampleUrl"
              type="url"
              inputMode="url"
              autoComplete="off"
              spellCheck={false}
              placeholder="https://example.com/api/BTC"
              value={exampleUrl}
              onChange={(event) => setExampleUrl(event.target.value)}
            />
            <p className="mt-1 text-xs leading-relaxed text-ink/55">
              A concrete request an agent can make. We probe this once; if you leave it blank we use the endpoint URL.
            </p>
          </div>

          <div className="mt-5">
            <label className={LABEL} htmlFor="tags">
              Tags
            </label>
            <input
              className={FIELD}
              id="tags"
              name="tags"
              autoComplete="off"
              placeholder="finance, prices, crypto"
              value={tags}
              onChange={(event) => setTags(event.target.value)}
            />
            <p className="mt-1 text-xs leading-relaxed text-ink/55">Comma-separated, up to 20 tags.</p>
          </div>

          <details className="mt-5">
            <summary className="cursor-pointer text-sm font-medium text-ink/80">Optional call metadata</summary>
            <p className="mt-2 text-xs leading-relaxed text-ink/55">
              Parameters, response format, rate limit and an example response.
            </p>
            <div className="mt-4 grid gap-5 rounded-lg border border-[color:var(--lp-line)] p-4 sm:grid-cols-2">
              <div>
                <label className={LABEL} htmlFor="parameters">
                  Parameters
                </label>
                <input
                  className={FIELD}
                  id="parameters"
                  name="parameters"
                  placeholder="symbol (string, required), limit (int, optional)"
                  value={parameters}
                  onChange={(event) => setParameters(event.target.value)}
                />
              </div>
              <div>
                <label className={LABEL} htmlFor="response-format">
                  Response format
                </label>
                <input
                  className={FIELD}
                  id="response-format"
                  name="responseFormat"
                  placeholder="application/json"
                  value={responseFormat}
                  onChange={(event) => setResponseFormat(event.target.value)}
                />
              </div>
              <div>
                <label className={LABEL} htmlFor="rate-limit">
                  Rate limit
                </label>
                <input
                  className={FIELD}
                  id="rate-limit"
                  name="rateLimit"
                  placeholder="60 requests per minute"
                  value={rateLimit}
                  onChange={(event) => setRateLimit(event.target.value)}
                />
              </div>
              <div>
                <label className={LABEL} htmlFor="response-example">
                  Response example
                </label>
                <input
                  className={FIELD}
                  id="response-example"
                  name="responseExample"
                  placeholder='{"symbol":"BTC","usd":…}'
                  value={responseExample}
                  onChange={(event) => setResponseExample(event.target.value)}
                />
              </div>
            </div>
          </details>

          <button
            className="lp-btn lp-btn-primary mt-6 h-12 px-6"
            type="submit"
            disabled={busy}
          >
            {busy ? "Registering…" : "Register external endpoint"}
          </button>
          <p className="mt-2 text-xs leading-relaxed text-ink/50">
            We store the route and probe it once. Your server keeps answering the 402 and serving the data; registration
            does not deploy, proxy or verify your endpoint.
          </p>

          {errors.length > 0 ? (
            <div className="mt-5 rounded-lg border border-amber-500/40 bg-amber-500/5 p-4 text-sm text-ink/85" role="alert">
              <ul className="list-disc space-y-1 pl-5">
                {errors.map((error) => (
                  <li key={error}>{error}</li>
                ))}
              </ul>
            </div>
          ) : null}

          {result?.endpoint ? (
            <div className="mt-5 rounded-lg border border-[color:var(--lp-mint)] p-4 text-sm text-ink/80" role="status">
              <p className="font-semibold text-ink">
                {result.endpoint.service_name ?? result.endpoint.slug}{" "}
                <span className="font-normal text-ink/60">({result.endpoint.slug})</span>
              </p>
              <p className="mt-1 inline-block rounded border border-emerald-500/40 px-2 py-0.5 text-xs text-emerald-700">
                {result.label}
              </p>
              {result.probe?.sentence ? <p className="mt-2 text-xs text-ink/70">{result.probe.sentence}</p> : null}
              <p className="mt-2 break-all text-xs text-ink/65">
                Your endpoint:{" "}
                <a className="underline" href={result.endpoint.endpoint_url} rel="noopener noreferrer">
                  {result.endpoint.endpoint_url}
                </a>
              </p>
              {result.listingUrl ? (
                <p className="mt-2 text-xs">
                  <a className="underline" href={result.listingUrl}>
                    See the listing
                  </a>{" "}
                  — registered, not hosted; no data flows through our proxy.
                </p>
              ) : null}
            </div>
          ) : null}
        </div>
      </form>
    </div>
  );
}
