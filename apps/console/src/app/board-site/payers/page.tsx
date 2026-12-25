import type { Metadata } from "next";
import Link from "next/link";
import { PayerTypeTable } from "@/components/board-site/PayerTypeView";
import { BOARD_PAGES, boardUrl } from "@/lib/board-site";
import {
  IMPORTANT_SOURCE_NOTE,
  PAYER_TYPE_RULE,
  payerTypeField,
  payerTypeSnapshot,
} from "@/lib/payer-types";

export const dynamic = "force-dynamic";
export const revalidate = 0;

const page = BOARD_PAGES.find((entry) => entry.path === "/payers")!;

export const metadata: Metadata = {
  title: { absolute: page.title },
  description: page.description,
  alternates: { canonical: boardUrl(page.path) },
  openGraph: {
    type: "website",
    siteName: "402board",
    url: boardUrl(page.path),
    title: page.title,
    description: page.description,
  },
  robots: { index: true, follow: true },
};

/**
 * #1352 / #1375 — the payer view.
 *
 * The row's type is three-way and, for a 7702 payer, carries the delegate and the account's key state.
 * The committed snapshot is re-generated with `node scripts/probe-payer-types.mjs --write`; the fixture
 * view (PAYER_FIXTURES=1) renders the labelled fixture set used by the tests and screenshots.
 */
export default function PayersPage() {
  const fixture = process.env.PAYER_FIXTURES === "1";
  const snapshot = payerTypeSnapshot(fixture);

  return (
    <main className="board bs-page">
      <header className="bs-page-head">
        <p className="bs-eyebrow">
          <Link href="/">← the board</Link>
        </p>
        <h1>Payers — type and account keys</h1>
        <p>
          The top payers of the paid directories, with the three-way account type and — for an EIP-7702 payer —
          the delegate, its verification status and the account&apos;s key count. Measured {snapshot.measuredAt} on
          Base mainnet (eip155:8453).
        </p>
      </header>

      {fixture ? (
        <p className="bs-callout bs-fixture-notice" data-fixture-notice>
          <strong>Fixture view.</strong> This render uses the labelled fixture set (<code>PAYER_FIXTURES=1</code>),
          not on-chain reads: the frames row is keyCount 0 and the keyCount 1/2 rows exist to exercise the key type
          and expiry rendering.
        </p>
      ) : null}

      <p className="bs-callout">
        <strong>7702-delegated is not &ldquo;a service holds the key&rdquo;.</strong> {PAYER_TYPE_RULE}
      </p>

      <section className="bs-section" aria-labelledby="payers-heading">
        <h2 id="payers-heading">Top payers</h2>
        <PayerTypeTable snapshot={snapshot} fixture={fixture} />
        <p className="board-note">
          {snapshot.payerRecords.length} payer{snapshot.payerRecords.length === 1 ? "" : "s"} in this{" "}
          {fixture ? "fixture" : "dated snapshot"} · measured {snapshot.measuredAt} · source: {snapshot.source ?? "the payer probe"}
        </p>
      </section>

      <section className="bs-section" aria-labelledby="field-heading">
        <h2 id="field-heading">How to read the field</h2>
        <div className="bs-prose">
          <ul>
            <li>
              <strong>EOA</strong> — no code at the address.
            </li>
            <li>
              <strong>7702-delegated EOA</strong> — code is <code>0xef0100</code> plus the 20-byte delegate; the
              delegate is named when we have a cited identity, otherwise its address is shown.
            </li>
            <li>
              <strong>contract</strong> — non-empty code that is not a 7702 designator; named and verified or not.
            </li>
            <li>
              <strong>root key only</strong> — for CaliburEntry, <code>keyCount() = 0</code>: no registered extra keys,
              and the root key is the account itself (its own EOA key).
            </li>
            <li>
              <strong>extra keys</strong> — <code>keyCount() &gt; 0</code>: each key is listed by type (P256 /
              WebAuthnP256 / Secp256k1) and expiry when non-zero. An extra key is a listed state, never a safety
              verdict, and root-key-only and a service key registered are different states.
            </li>
          </ul>
          <p>{IMPORTANT_SOURCE_NOTE}</p>
          <p>
            Example field (frames payer, keyCount 0):{" "}
            <code data-example-frame-field>
              {payerTypeField(snapshot.payerRecords.find((payer) => payer.address === "0x555ce236c0220695b68341bc48c68d52210cc35b") ?? snapshot.payerRecords[0])}
            </code>
          </p>
        </div>
      </section>
    </main>
  );
}
