import type { Metadata } from "next";
import "../landing.css";
import { TryConsole } from "./TryConsole";
import { PaidMainnet } from "@/components/PaidMainnet";

export const metadata: Metadata = {
  title: "Try the gate",
  description:
    "Send a real x402 payment challenge to the hosted PayStage API and see the verdict. No install, no key, no account.",
};

export default async function TryPage({
  searchParams,
}: {
  searchParams: Promise<{ channel?: string | string[]; from?: string | string[] }>;
}) {
  const params = await searchParams;
  // `?channel=` is canonical; `?from=` is the legacy spelling from #326.
  const channel = typeof params.channel === "string" ? params.channel : typeof params.from === "string" ? params.from : undefined;
  return (
    <main className="lp-wrap" style={{ paddingTop: 48, paddingBottom: 72 }}>
      <h1 style={{ fontSize: 34, lineHeight: 1.15, margin: 0 }}>
        Send a real payment challenge. Get a real verdict.
      </h1>
      <p style={{ marginTop: 14, fontSize: 17, maxWidth: 720, opacity: 0.85 }}>
        This calls the hosted API for real — no mock, no key, no account. Three scenarios
        below, each one a payment an agent could plausibly be asked to sign.
      </p>
      <p style={{ marginTop: 10, fontSize: 14, maxWidth: 720, opacity: 0.6 }}>
        Every call from this page is labelled <code>x-paystage-source: our-probe</code> so it is
        never counted as an operator caller. The verdicts are computed by the same evaluator the
        npm packages ship.
      </p>

      <TryConsole channel={channel} />
      <PaidMainnet />

      <section style={{ marginTop: 48, maxWidth: 720 }}>
        <h2 style={{ fontSize: 20, marginBottom: 8 }}>What you are looking at</h2>
        <p style={{ opacity: 0.8 }}>
          A policy that allows one payee, one asset, one network, a 0.10 USDC ceiling, and a
          0.05 USDC human-approval threshold. The <strong>allowed</strong> case passes; the{" "}
          <strong>unknown payee</strong> is denied by the allow-list rather than by the amount,
          which is the case a single spend cap cannot catch; the <strong>over-cap</strong> case is
          denied on amount; the <strong>needs a human</strong> case is under the ceiling but over
          the threshold, so it returns <code>review</code> with a packet.
        </p>
        <p style={{ opacity: 0.8 }}>
          The verdict is <code>pay</code>, <code>review</code> or <code>do_not_pay</code>,
          with the rule that fired. A denial happens <em>before</em> anything is signed —
          that is the whole point, and it is what{" "}
          <code>@paystage/x402-guard</code> enforces inside an agent&apos;s payment loop.
        </p>
      </section>
    </main>
  );
}
