import type { ReactNode } from "react";
import Link from "next/link";

import { SETTLEMENT_COST, settlementCostSourceLine } from "@/lib/settlement-cost";
import {
  SERVICES,
  gapsFor,
  marginLabel,
  marginsFor,
  money,
  resaleStatus,
  signedMoney,
  type ServiceRow,
  assertHumanServices,
} from "@/lib/human-services";

/**
 * #965 — the per-call services block on `/pricing`.
 *
 * One section, built like the holder block above it: a card per service, every third-party number
 * beside the sentence it was read from and the date it was read. The data attributes are not
 * decoration — the test reads them and fails when a rendered price or margin has no source or date
 * beside it, which is the shape rule 28 asks for.
 *
 * A row we may not resell carries **no our-price and no margin**: it carries the quoted reason
 * instead. That is the difference between a page that prices a service and a page that assumes a
 * licence it never read.
 */

assertHumanServices();

function Provenance({ children }: { children: ReactNode }) {
  return <p className="mt-1 break-words text-xs leading-relaxed text-ink/70">{children}</p>;
}

function ServiceCard({ row }: { row: ServiceRow }) {
  const priced = resaleStatus(row) === "resellable";
  const lines = marginsFor(row);
  const gaps = gapsFor(row);

  return (
    <div
      data-service-id={row.id}
      data-resale-status={resaleStatus(row)}
      data-third-party-usd={row.thirdParty.map((price) => price.priceUsd).join("|")}
      data-our-usd={row.our ? [row.our.priceLowUsd, row.our.priceHighUsd].join("|") : ""}
      data-margin-usd={lines.map((line) => line.netUsd).join("|")}
      data-source-url={row.thirdParty.map((price) => price.url).join(" | ")}
      data-source-read-on={row.thirdParty.map((price) => price.readOn).join("|")}
      data-gaps={gaps.join("; ")}
      className="rounded-lg border border-ink/10 bg-white/60 p-4"
    >
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="text-base font-semibold text-ink">{row.name}</h3>
        <span
          className={
            priced
              ? "rounded-full border border-emerald-300 bg-emerald-100 px-2 py-0.5 text-xs font-semibold text-emerald-950"
              : "rounded-full border border-amber-300 bg-amber-100 px-2 py-0.5 text-xs font-semibold text-amber-950"
          }
        >
          {priced ? "resellable" : "not resellable"}
        </span>
      </div>
      <p className="mt-1 text-sm text-ink/70">
        {row.provider} · {row.unit}
      </p>

      {priced ? (
        <div className="mt-3 space-y-2">
          {row.thirdParty.flatMap((thirdParty) =>
            lines
              .filter((line) => line.thirdPartyUsd === thirdParty.priceUsd)
              .map((line) => (
                <div
                  key={`${thirdParty.name}-${line.ourUsd}`}
                  className="rounded-md border border-ink/10 bg-white/60 p-3 text-sm"
                >
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <span className="min-w-0 break-words font-medium text-ink/80">{thirdParty.name}</span>
                    <span className="tabular-nums font-medium text-ink">net margin {marginLabel(line)}</span>
                  </div>
                  <dl className="mt-1 grid grid-cols-2 gap-x-3 gap-y-1 text-xs text-ink/70 sm:grid-cols-4">
                    <div>
                      <dt className="text-ink/60">third party</dt>
                      <dd className="tabular-nums">{money(thirdParty.priceUsd)}</dd>
                    </div>
                    <div>
                      <dt className="text-ink/60">our price</dt>
                      <dd className="tabular-nums">{money(line.ourUsd)}</dd>
                    </div>
                    <div>
                      <dt className="text-ink/60">gross</dt>
                      <dd className="tabular-nums">{signedMoney(line.grossUsd)}</dd>
                    </div>
                    <div>
                      <dt className="text-ink/60">settlement</dt>
                      <dd className="tabular-nums">{money(line.settlementUsd)}</dd>
                    </div>
                  </dl>
                </div>
              )),
          )}
        </div>
      ) : (
        <div className="mt-3 text-sm leading-relaxed text-ink/80">
          <p>
            <strong className="text-ink/80">Their price:</strong>{" "}
            {row.thirdParty.map((price) => `${price.name} ${price.priceText}`).join("; ")}.
          </p>
          <p className="mt-1">
            <strong className="text-ink/80">Our resale price:</strong> not offered.
          </p>
          <p className="mt-1">
            <strong className="text-ink/80">Margin:</strong> not computed — there is no lawful path to buy and resell this
            service.
          </p>
          <p className="mt-2 rounded-md border border-amber-200 bg-amber-50/60 p-3 text-ink/80">
            <strong className="text-ink">not resellable</strong> — {row.resale.reason}
          </p>
        </div>
      )}

      <div className="mt-3 border-t border-ink/10 pt-2">
        {row.thirdParty.map((price) => (
          <Provenance key={`${price.name}-source`}>
            <strong className="text-ink/70">{price.name}:</strong> <em>&ldquo;{price.quote}&rdquo;</em>{" "}
            <a className="break-words underline decoration-ink/20 underline-offset-2" href={price.url}>
              {price.url}
            </a>
            , read {price.readOn}.{price.note ? ` ${price.note}` : ""}
          </Provenance>
        ))}
        {priced && row.our ? (
          <Provenance>
            <strong className="text-ink/70">Our price:</strong> {row.our.priceText} ({row.our.status}) —{" "}
            <code className="rounded bg-ink/5 px-1 py-0.5 text-[11px]">{row.our.source}</code>, {row.our.readOn}.{" "}
            <em>&ldquo;{row.our.quote}&rdquo;</em>
          </Provenance>
        ) : null}
        <Provenance>
          <strong className="text-ink/70">Resale basis:</strong>{" "}
          {priced && row.resale.basis ? <>{row.resale.basis} </> : null}
          <em>&ldquo;{row.resale.quote}&rdquo;</em>{" "}
          <a className="break-words underline decoration-ink/20 underline-offset-2" href={row.resale.url}>
            {row.resale.url}
          </a>
          , read {row.resale.readOn}.
          {row.resale.secondQuote && row.resale.secondUrl ? (
            <>
              {" "}
              <em>&ldquo;{row.resale.secondQuote}&rdquo;</em>{" "}
              <a className="break-words underline decoration-ink/20 underline-offset-2" href={row.resale.secondUrl}>
                {row.resale.secondUrl}
              </a>
              , read {row.resale.secondReadOn}.
            </>
          ) : null}
        </Provenance>
      </div>
    </div>
  );
}

export function HumanServicesPricingSection() {
  return (
    <section
      id="per-call-services"
      aria-labelledby="per-call-services-title"
      className="mt-12 rounded-lg border border-ink/10 bg-ink/[0.02] p-5"
    >
      <h2 id="per-call-services-title" className="text-lg font-semibold text-ink">
        Three per-call services: what we resell, and at what margin
      </h2>
      <p className="mt-2 text-sm leading-relaxed text-ink/80">
        Two of these clear a resale path and are priced with a margin; the third is the one a reader might expect first,
        and we may not resell it. Every third-party figure below carries the URL it was read from, the exact sentence and
        the date it was read, and every margin is arithmetic —{" "}
        <strong className="text-ink/80">our price − third-party price − settlement</strong> — not a figure typed into the
        page.
      </p>
      <p className="mt-2 text-xs leading-relaxed text-ink/60">
        The backlog called these &ldquo;human services&rdquo;. Two are register lookups a machine performs and one is
        document retrieval; the measure that matters for pricing is <em>per call</em>, and each row states its own unit.
      </p>

      <div className="mt-5 space-y-4">
        {SERVICES.map((row) => (
          <ServiceCard key={row.id} row={row} />
        ))}
      </div>

      <p className="mt-4 text-sm leading-relaxed text-ink/70">
        Each of these rows also appears on the{" "}
        <Link className="underline decoration-ink/20 underline-offset-2" href="/catalogue">
          per-call service catalogue
        </Link>
        , which marks its gap status — covered, vendor exists but publishes no price, no public vendor, or not resellable —
        and prints no number where there is no sourced price.
      </p>

      <p className="mt-4 rounded-md border border-ink/10 bg-white/60 p-3 text-xs leading-relaxed text-ink/60">
        <strong className="text-ink/80">The settlement fee in every net margin.</strong> The net column subtracts{" "}
        {money(SETTLEMENT_COST.usdPerPayment)} per payment from every line. {settlementCostSourceLine()}
      </p>
    </section>
  );
}
