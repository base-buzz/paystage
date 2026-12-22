import {
  externalEndpointLabel,
  formatExternalPrice,
  probeSentence,
  type ExternalEndpoint,
} from "@/lib/mint/external";
import { RouteAcceptsLine } from "@/components/RouteAcceptsLine";

/**
 * The rendered list of externally registered (bring-your-own) endpoints.
 *
 * Every row says **registered, probed — not hosted** (or **registered, not probed — not hosted** when the probe got
 * no HTTP answer) so a reader can tell it apart from a `hosted by 402board` row. The links go to the seller's own
 * server; nothing in this list points at `/api/hosted/<slug>` because we do not proxy an external endpoint.
 */
export function ExternalEndpointsView({ rows, readAt = null }: { rows: ExternalEndpoint[]; readAt?: string | null }) {
  if (rows.length === 0) {
    return (
      <p className="mt-8 rounded-lg border border-white/10 p-4 text-sm text-ink/70">
        No external endpoints are registered yet.{" "}
        <a className="underline" href="/mint/register">
          Register your own x402 endpoint
        </a>{" "}
        to list it here without hosting it.
      </p>
    );
  }

  return (
    <ul className="mt-8 space-y-3">
      {rows.map((row) => (
        <li
          key={row.slug}
          id={`endpoint-${row.slug}`}
          data-endpoint={row.slug}
          data-hosting="external"
          className="rounded-lg border border-white/10 p-4"
        >
          <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
            <a
              className="break-words font-mono text-base underline"
              href={row.endpoint_url}
              rel="noopener noreferrer"
            >
              {row.service_name ?? row.slug}
            </a>
            <span className="rounded border border-emerald-400/40 px-2 py-0.5 text-xs leading-5 text-emerald-200">
              {externalEndpointLabel(row)}
            </span>
            <span className="text-sm font-semibold">{formatExternalPrice(row.price_micro_usd)}</span>
          </div>
          <RouteAcceptsLine
            networks={row.networks}
            readAt={readAt ?? row.probe_at}
            className="mt-1 font-mono text-xs leading-relaxed text-ink/70"
          />

          {row.description ? (
            <p className="mt-2 max-w-2xl text-sm leading-relaxed text-ink/70">{row.description}</p>
          ) : null}

          <dl className="mt-3 grid items-baseline gap-x-4 gap-y-1.5 text-sm sm:grid-cols-[9rem_minmax(0,1fr)]">
            <dt className="text-ink/55">Example request</dt>
            <dd className="min-w-0 break-all font-mono text-xs leading-relaxed text-ink/85">
              <a className="underline" href={row.example_url} rel="noopener noreferrer">
                {row.example_url}
              </a>
            </dd>
            <dt className="text-ink/55">Endpoint</dt>
            <dd className="min-w-0 break-all font-mono text-xs leading-relaxed text-ink/85">
              <a className="underline" href={row.endpoint_url} rel="noopener noreferrer">
                {row.endpoint_url}
              </a>
            </dd>
            <dt className="text-ink/55">payTo</dt>
            <dd className="min-w-0 break-all font-mono text-xs leading-relaxed text-ink/85">{row.pay_to}</dd>
            {row.tags.length > 0 ? (
              <>
                <dt className="text-ink/55">Tags</dt>
                <dd className="break-words text-xs leading-relaxed text-ink/80">{row.tags.join(" · ")}</dd>
              </>
            ) : null}
            {row.parameters ? (
              <>
                <dt className="text-ink/55">Parameters</dt>
                <dd className="break-words font-mono text-xs leading-relaxed text-ink/75">{row.parameters}</dd>
              </>
            ) : null}
            {row.response_format ? (
              <>
                <dt className="text-ink/55">Response format</dt>
                <dd className="break-all font-mono text-xs leading-relaxed text-ink/75">{row.response_format}</dd>
              </>
            ) : null}
            {row.rate_limit ? (
              <>
                <dt className="text-ink/55">Rate limit</dt>
                <dd className="break-all font-mono text-xs leading-relaxed text-ink/75">{row.rate_limit}</dd>
              </>
            ) : null}
          </dl>

          <p className="mt-2 break-all text-xs leading-relaxed text-ink/60">{probeSentence(row)}</p>
        </li>
      ))}
    </ul>
  );
}
