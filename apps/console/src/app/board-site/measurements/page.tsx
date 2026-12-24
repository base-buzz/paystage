import type { Metadata } from "next";

import { MeasurementBoard } from "@/components/board-site/MeasurementBoard";
import { readVerdicts } from "@/lib/board-verdicts";
import { CLAIM_KINDS, deriveMeasurementBoard } from "@/lib/board-measurements";
import { BOARD_PAGES, boardUrl } from "@/lib/board-site";

export const dynamic = "force-dynamic";
export const revalidate = 0;

const page = BOARD_PAGES.find((entry) => entry.path === "/measurements")!;

export const metadata: Metadata = {
  title: page.title,
  description: page.description,
  alternates: { canonical: boardUrl(page.path) },
  robots: { index: true, follow: true },
};

const KIND_COPY: Record<(typeof CLAIM_KINDS)[number], { check: string; meaning: string }> = {
  challenge: {
    check: "probe.challenge",
    meaning: "the target answers with an x402 payment challenge (and, when named, the claimed payee and price agree)",
  },
  dead_host: {
    check: "probe.dead_host",
    meaning: "the target does not answer within the board probe's timeout",
  },
  payee_binding: {
    check: "probe.payee_binding",
    meaning: "the target's payment challenge names the claimed payee address",
  },
  corrected_price: {
    check: "probe.corrected_price",
    meaning: "the target's payment challenge quotes the claimed USDC price",
  },
};

function unavailableReason(reason: string): string {
  switch (reason) {
    case "not_configured":
      return "this build has no measurements index configured";
    case "no_service_key":
      return "this build cannot read the measurements table (no service key)";
    case "forbidden":
      return "the measurements table refused the read";
    default:
      return "the measurements table did not answer";
  }
}

const EXAMPLE = `{
  "claim": {
    "kind": "corrected_price",
    "target": "https://seller.example/resource",
    "priceUsdc": "0.005",
    "payee": "0xabf4fabd7c416fb67202e5f9002389fc75e2a9d0"
  },
  "evidence": {
    "source": "manual probe",
    "observedAt": "2026-12-14T12:00:00Z",
    "note": "the 402 challenge quotes 0.005 USDC at this payee"
  },
  "bond": {
    "address": "0xabf4fabd7c416fb67202e5f9002389fc75e2a9d0",
    "amount": "1000000",
    "commitment": "sample-commitment"
  }
}`;

export default async function MeasurementsPage() {
  const read = await readVerdicts();
  const view = read.ok ? deriveMeasurementBoard(read.rows) : null;
  const unavailable = read.ok ? null : unavailableReason(read.reason);

  return (
    <main className="board bs-page">
      <header className="bs-page-head">
        <h1>Measurements</h1>
        <p>
          Anyone can submit a claim about what an x402 host is. The board re-runs its own probe, records a verdict with
          the check that decided it, credits an accepted claim to the submitter&apos;s address, and slashes the bond on
          a rejected one. A claim already judged cannot earn twice.
        </p>
      </header>

      <MeasurementBoard view={view} unavailable={unavailable} />

      <section className="bs-section bs-prose" aria-labelledby="submit-heading">
        <h2 id="submit-heading">How to submit a claim</h2>
        <p>
          Send <code>POST https://402board.com/api/board/measurements</code> with a JSON body carrying{" "}
          <code>claim</code>, <code>evidence</code> and <code>bond</code>. The target is validated as a public https URL
          before anything probes it, and the probe&apos;s answer — not the evidence — decides the verdict.
        </p>
        <dl className="bs-kv bs-kv-claims">
          {CLAIM_KINDS.map((kind) => (
            <div key={kind}>
              <dt>
                <code>{kind}</code>
              </dt>
              <dd>
                {KIND_COPY[kind].meaning}. Deciding check: <code>{KIND_COPY[kind].check}</code>.
              </dd>
            </div>
          ))}
        </dl>
        <p>
          <strong>Evidence</strong> is recorded for audit and shown beside the verdict; it is never used as the label.{" "}
          <strong>Bond</strong> carries the submitter&apos;s address and a recorded commitment. It is not a payment
          path: no token or USDC is transferred here, no buyer pays and no seller receives. A rejected claim records
          the bond as slashed; an accepted claim records it as released.
        </p>
        <p>
          The same canonical claim — same kind, target, payee and price — has one claim hash and one verdict row. A
          repeat submission returns the existing verdict with <code>duplicate: true</code> and{" "}
          <code>credited: false</code>, so it cannot earn a second credit.
        </p>
        <pre className="board-code">
          <code>{EXAMPLE}</code>
        </pre>
        <p>
          The page&apos;s own read is the same table the verdicts are stored in; the method is documented here so a
          submitter can reproduce every check.
        </p>
      </section>
    </main>
  );
}
