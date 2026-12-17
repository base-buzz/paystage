import type { Metadata } from "next";
import Link from "next/link";

import "../../landing.css";
import { ExternalRegisterForm } from "./ExternalRegisterForm";

export const metadata: Metadata = {
  title: "Register your own x402 endpoint — mint402",
  description:
    "Bring your own x402 endpoint: supply its URL, price, networks, payTo, tags and example request, or import an x402.json URL to prefill the route. The endpoint stays on your server; we record and probe it, and no data flows through our proxy.",
  alternates: { canonical: "https://mint402.xyz/mint/register" },
  openGraph: {
    type: "website",
    url: "https://mint402.xyz/mint/register",
    siteName: "mint402",
    title: "Register your own x402 endpoint.",
    description: "Your endpoint, your price, your networks, your payTo. We record and probe it — not hosted.",
  },
  twitter: {
    card: "summary",
    title: "Register your own x402 endpoint.",
    description: "Your endpoint, your price, your networks, your payTo. We record and probe it — not hosted.",
  },
};

/**
 * `/mint/register` on mint402.xyz — the bring-your-own registration form.
 *
 * The seller's server keeps answering the challenge and serving the data; this page only records the route and
 * probes it once. The hosted mint at `/` stays the fallback.
 */
export default function MintRegisterPage() {
  return (
    <div className="lp">
      <main className="lp-wrap" style={{ paddingTop: 72, paddingBottom: 96 }}>
        <p className="lp-eyebrow">MINT402 · BRING YOUR OWN ENDPOINT</p>
        <h1 className="lp-h1" style={{ maxWidth: "20ch" }}>
          Register your own x402 endpoint.
        </h1>
        <p className="lp-lede" style={{ maxWidth: "56ch" }}>
          Already run a server that answers an x402 402? Keep it there. Supply the URL, the price you charge, the
          networks you accept, your payTo and the metadata an agent needs — or paste an <span className="font-mono">x402.json</span>{" "}
          URL to prefill the route.
        </p>
        <p className="mt-4 max-w-2xl text-sm leading-relaxed text-ink/65">
          We record the route and probe it once. Your endpoint stays on your server, your customers pay your address, and{" "}
          <strong className="text-ink">no data flows through our proxy</strong>. Registration is not verification: the
          listing says <span className="font-mono">probed: answered 402 on &lt;date&gt;</span> or{" "}
          <span className="font-mono">not probed</span>, and its badge says{" "}
          <strong className="text-ink">registered, probed — not hosted</strong>.
        </p>
        <p className="mt-3 max-w-2xl text-sm leading-relaxed text-ink/65">
          Only have a source URL and want us to host the 402 and set the price?{" "}
          <Link className="underline" href="/mint">
            Use the hosted mint
          </Link>{" "}
          instead — it stays the fallback.
        </p>

        <ExternalRegisterForm />

        <section className="mt-14 max-w-2xl border-t border-[color:var(--lp-line)] pt-6" aria-labelledby="byo-what">
          <h2 className="text-sm font-semibold text-ink" id="byo-what">
            What registration does, exactly
          </h2>
          <ul className="mt-3 list-disc space-y-2 pl-5 text-sm leading-relaxed text-ink/60">
            <li>
              Saves your endpoint URL, method, price, allowed networks, payTo, description, example request, tags and
              optional parameters, response format and rate limit.
            </li>
            <li>
              Calls your example request URL once, through a public-address-only guard, and records what its 402 named —
              in particular whether it named your payTo. That observation is dated and is not a verification.
            </li>
            <li>
              Lists the row on the endpoint page with the seller&rsquo;s price, payTo, networks, tags, example URL and{" "}
              <strong className="text-ink">registered, probed — not hosted</strong>.
            </li>
            <li>
              Never proxies your data and never answers for your endpoint under <span className="font-mono">/api/hosted</span>.
            </li>
          </ul>
        </section>
      </main>
    </div>
  );
}
