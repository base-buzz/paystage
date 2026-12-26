import type { Metadata } from "next";
import Link from "next/link";
import { BOARD_PAGES, boardUrl } from "@/lib/board-site";
import {
  HOST_LIVENESS,
  formatLivenessCount,
  manifestResourceCountSentence,
  manifestResourceShapeLabel,
  manifestResourceSourceSentence,
} from "@/lib/host-liveness";

export const dynamic = "force-dynamic";
export const revalidate = 0;

const page = BOARD_PAGES.find((entry) => entry.path === "/discovery")!;

export const metadata: Metadata = {
  title: page.title,
  description: page.description,
  alternates: { canonical: boardUrl(page.path) },
  robots: { index: true, follow: true },
};

/**
 * `/discovery` — the manifest resource shapes (#1588).
 *
 * The 2026-12-16 discovery manifests advertised 6,120 resource strings, and 134 of them were not
 * absolute URLs: a relative path such as `/payable`, or a method-prefixed string such as
 * `POST /api/…`. The sweep used to fetch those as paths and count the failure as status 0, which made
 * the atlas's valid-resource count look like 6,120 when it is 5,986. This page states the count, the
 * two shapes that are resolved before a sweep, and the per-host split, all from the committed
 * capture the guard re-derives. It reads the dated capture and makes no request.
 */
export default function DiscoveryPage() {
  const record = HOST_LIVENESS;
  const resources = record.manifestResources;
  const n = formatLivenessCount;

  return (
    <main className="board bs-page bs-discovery-page">
      <header className="bs-page-head">
        <p className="bs-eyebrow">
          <Link href="/">← the settlement board</Link> · <Link href="/liveness">host liveness</Link> ·{" "}
          <Link href="/method">the method</Link>
        </p>
        <h1>A manifest string is not a URL until it is resolved</h1>
        <p>
          A discovery file advertises its resources as strings, and a string is not always a URL. On{" "}
          {String(resources?.at ?? "an unrecorded date").slice(0, 10)} the manifests of the root-404 hosts
          advertised {n(resources?.advertised ?? 0)} resource strings; {n(resources?.validResourceCount ?? 0)} were
          already absolute URLs and {n(resources?.shaped ?? 0)} were shapes that have to be resolved against their
          manifest origin before anything is fetched. Counting the unresolved ones as a failed probe is what made the
          valid-resource count wrong.
        </p>
      </header>

      <p className="bs-callout" data-manifest-resource-count data-atlas-resource-total={resources?.validResourceTotal ?? 0} data-atlas-valid-resources={resources?.validResourceCount ?? 0} data-atlas-unresolved-shapes={resources?.counts.unresolved ?? 0}>
        <strong>The count.</strong> {manifestResourceCountSentence(record)} {manifestResourceSourceSentence(record)}
      </p>

      <dl className="bs-kv" data-manifest-resource-summary>
        <div>
          <dt>Valid resource URLs</dt>
          <dd>
            <strong>{resources ? resources.validResourceLine : "unreadable"}</strong> advertised strings are absolute
            http(s) URLs
          </dd>
        </div>
        <div>
          <dt>Shapes resolved</dt>
          <dd>
            {n(resources?.shaped ?? 0)} strings — {n(resources?.counts.relative ?? 0)} relative and{" "}
            {n(resources?.counts.methodPrefixed ?? 0)} method-prefixed
          </dd>
        </div>
        <div>
          <dt>Unresolved</dt>
          <dd>
            {n(resources?.counts.unresolved ?? 0)} strings labelled <code>unresolved — shape</code>; a labelled
            string is never fetched and never gets a status 0
          </dd>
        </div>
        <div>
          <dt>Distinct targets</dt>
          <dd>
            {n(resources?.distinctTargets ?? 0)} after resolution (a manifest may repeat a string, and two hosts may
            advertise the same path)
          </dd>
        </div>
        <div>
          <dt>Source</dt>
          <dd>
            Committed manifest strings <code>data/host-liveness/manifest-resources-2026-12-16.json</code>, resolved by{" "}
            <code>scripts/lib/host-state.mjs</code> and re-derived by <code>scripts/check-host-state.mjs</code>
          </dd>
        </div>
      </dl>

      <section className="bs-section" aria-labelledby="shapes">
        <h2 id="shapes">What a shape is, and what happens to it</h2>
        <div className="bs-prose">
          <ul>
            <li>
              <strong>relative</strong> — a path such as <code>/payable</code>. It resolves against the manifest
              origin: <code>https://payable.nsgoods.org/payable</code>. The origin is the host the manifest came from,
              never the visitor&rsquo;s host.
            </li>
            <li>
              <strong>method-prefixed</strong> — a string such as <code>POST /api/auth/forecast-requests</code>. The
              method is parsed off the front and kept beside the path, and the path resolves on the origin:{" "}
              <code>POST https://quotient-api-gateway.onrender.com/api/auth/forecast-requests</code>. The method is
              what the seller said to call it with, not a method we tried.
            </li>
            <li>
              <strong>unresolved — shape</strong> — a bare method (<code>POST</code>), a sentence,{" "}
              <code>mailto:</code>, a protocol-relative <code>//host/x</code>. There is no origin-relative URL to
              build, so it is labelled and left out of the sample. It keeps its place in the manifest total: a
              labelled string is not silently dropped.
            </li>
          </ul>
          <p>
            A resolved URL is still only a target. The sweep fetches it with GET unless the manifest named a method,
            and a 402 is a challenge, not a sale; <Link href="/liveness">host liveness</Link> is where the answers are
            classified.
          </p>
        </div>
      </section>

      <section className="bs-section" aria-labelledby="hosts">
        <h2 id="hosts">
          The {n(resources?.hosts.length ?? 0)} hosts that advertised a shape
        </h2>
        <p className="bs-prose">
          Every host below advertised at least one string that was not already an absolute URL. The counts are the
          strings, and the examples are the resolved targets (or the labelled raw string when it could not be
          resolved).
        </p>
        <ul className="bs-shape-list" data-manifest-resource-hosts>
          {(resources?.hosts ?? []).map((host) => (
            <li className="bs-shape-host" key={host.host} data-shape-host={host.host} data-shape-count={host.shaped}>
              <div className="bs-shape-host-head">
                <a className="bs-liveness-host" href={`https://${host.host}`} rel="nofollow noopener">
                  {host.host}
                </a>
                <span className="bs-shape-count">{n(host.shaped)} shape{host.shaped === 1 ? "" : "s"}</span>
              </div>
              <p className="bs-shape-label" data-shape-label>
                {manifestResourceShapeLabel(host.counts)}
              </p>
              <ul className="bs-shape-examples">
                {host.examples.map((example, index) => (
                  <li key={`${host.host}-${index}`} data-resource-shape-example>
                    <code>{example.raw}</code>
                    {example.label ? (
                      <span className="bs-shape-unresolved"> {example.label}</span>
                    ) : (
                      <>
                        {" → "}
                        {example.method ? <strong>{example.method} </strong> : null}
                        <code>{example.url}</code>
                      </>
                    )}
                  </li>
                ))}
              </ul>
            </li>
          ))}
        </ul>
      </section>

      <p className="bs-prose">
        This is a dated read of what sellers advertised, by 402board / PayStage. It is not an endorsement of any host,
        and a resolved path is not evidence the path answers.
      </p>
    </main>
  );
}
