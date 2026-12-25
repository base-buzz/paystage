import Link from "next/link";

import { RouteAcceptsLine } from "@/components/RouteAcceptsLine";
import { WrappedValue } from "@/components/WrappedValue";

import {
  HOSTED_BY_LABEL,
  describeHandler,
  declaredSource,
  formatPriceMicros,
  shortAddress,
  type HostedEndpoint,
} from "@/lib/hosted-endpoints";
import { historyBasis } from "@/lib/mint/kind";

/**
 * The rendered list. Kept as a plain component (no data fetching) so the label test can render markup with fixture
 * rows and assert that the sentence is inside **every** listing, not merely somewhere on the page.
 */
export function OperatorsView({ rows, readAt = null }: { rows: HostedEndpoint[]; readAt?: string | null }) {
  if (rows.length === 0) {
    return (
      <p className="mt-8 rounded-lg border border-white/10 p-4 text-sm text-ink/70">
        No hosted endpoints are registered yet.{" "}
        <Link className="underline" href="/operators/new">
          Register one
        </Link>{" "}
        to put a slug, a price and a payout address behind a 402 challenge.
      </p>
    );
  }

  return (
    <ul className="mt-8 space-y-3">
      {rows.map((row) => {
        const source = declaredSource(row);
        return (
          <li
            key={row.slug}
            id={`endpoint-${row.slug}`}
            data-endpoint={row.slug}
            className="rounded-lg border border-white/10 p-4"
          >
            <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
              <Link className="font-mono text-base underline" href={`/api/hosted/${row.slug}`}>
                {row.slug}
              </Link>
              <span className="rounded border border-cyan-400/40 px-2 py-0.5 text-xs uppercase tracking-wide text-cyan-300">
                {HOSTED_BY_LABEL}
              </span>
              <span className="text-sm font-semibold">{formatPriceMicros(row.price_micro_usd)}</span>
              {row.data_kind ? (
                <span className="rounded border border-amber-400/40 px-2 py-0.5 text-xs uppercase tracking-wide text-amber-200">
                  {row.data_kind === "history" ? "history series" : "current value"}
                </span>
              ) : null}
            </div>
            <RouteAcceptsLine
              networks={[row.network]}
              readAt={readAt}
              className="mt-1 font-mono text-xs leading-relaxed text-ink/70"
            />
            <p
              className="mt-2 break-words text-xs leading-relaxed text-ink/70"
              data-source-provenance={source.kind}
            >
              source:{" "}
              <span className="font-mono text-ink/85">{source.label}</span>
              {source.kind === "declared" ? (
                <>
                  {" — "}
                  <a
                    className="underline [overflow-wrap:anywhere]"
                    href={source.url}
                    rel="noopener nofollow"
                    target="_blank"
                  >
                    <WrappedValue value={source.url} />
                  </a>
                </>
              ) : (
                <span className="text-ink/50"> — no upstream URL was declared for this endpoint</span>
              )}
            </p>
            <p className="mt-2 text-sm text-ink/70 [overflow-wrap:anywhere]">
              <span className="font-mono">
                <WrappedValue value={describeHandler(row.handler)} />
              </span>
            </p>
            {row.price_basis ? (
              <p className="mt-3 max-w-2xl text-sm leading-relaxed text-ink/70">{row.price_basis}</p>
            ) : row.data_kind === "history" ? (
              <p className="mt-3 max-w-2xl text-sm leading-relaxed text-ink/70">{historyBasis()}</p>
            ) : null}
            <p className="mt-1 text-xs text-ink/60">
              payout <span className="font-mono">{shortAddress(row.pay_to)}</span>
              {row.created_at ? ` · registered ${row.created_at.slice(0, 10)}` : " · registration date unknown"}
            </p>
          </li>
        );
      })}
    </ul>
  );
}
