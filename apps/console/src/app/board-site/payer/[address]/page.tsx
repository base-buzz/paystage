import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { PayerKeyList, PayerTypeField } from "@/components/board-site/PayerTypeView";
import { BASESCAN_ADDRESS } from "@/lib/board-model";
import { boardUrl, payerPath } from "@/lib/board-site";
import {
  IMPORTANT_SOURCE_NOTE,
  PAYER_TYPE_RULE,
  delegateCell,
  payerKindLabel,
  payerTypeSnapshot,
  rootKeySentence,
  shortAddress,
  type PayerTypeRecord,
} from "@/lib/payer-types";

export const dynamic = "force-dynamic";
export const revalidate = 0;

const EVM_ADDRESS = /^0x[0-9a-fA-F]{40}$/;

type PageProps = { params: Promise<{ address: string }> };

function findRecord(address: string, fixture: boolean): PayerTypeRecord | null {
  return payerTypeSnapshot(fixture).payerRecords.find((payer) => payer.address.toLowerCase() === address.toLowerCase()) ?? null;
}

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const { address } = await params;
  const clean = address.toLowerCase();
  const label = EVM_ADDRESS.test(clean) ? shortAddress(clean) : "unknown payer";
  const fixture = process.env.PAYER_FIXTURES === "1";
  const record = EVM_ADDRESS.test(clean) ? findRecord(clean, fixture) : null;
  return {
    title: `Payer ${label}`,
    description: record
      ? `The 402board payer view for ${label}: ${payerKindLabel(record.kind)}, delegate and account key state, measured on Base mainnet.`
      : `The 402board payer view for ${label}: its type and account keys on Base mainnet.`,
    alternates: { canonical: boardUrl(payerPath(clean)) },
    openGraph: {
      type: "website",
      siteName: "402board",
      url: boardUrl(payerPath(clean)),
      title: `Payer ${label}`,
    },
    robots: { index: true, follow: true },
  };
}

export default async function PayerPage({ params }: PageProps) {
  const { address } = await params;
  const clean = address.toLowerCase();
  if (!EVM_ADDRESS.test(clean)) notFound();

  const fixture = process.env.PAYER_FIXTURES === "1";
  const snapshot = payerTypeSnapshot(fixture);
  const record = findRecord(clean, fixture);

  if (!record) {
    return (
      <main className="board bs-page">
        <header className="bs-page-head">
          <p className="bs-eyebrow">
            <Link href="/payers">← all payers</Link>
          </p>
          <h1>Payer {shortAddress(clean)}</h1>
          <p>
            This address is not in the {fixture ? "fixture set" : "committed payer snapshot"} measured{" "}
            {snapshot.measuredAt}. We do not infer its type or key state without reading it — the probe is{" "}
            <code>node scripts/probe-payer-types.mjs</code>.
          </p>
        </header>
        <p className="bs-callout">{PAYER_TYPE_RULE}</p>
      </main>
    );
  }

  const readAt = record.readAt ?? snapshot.measuredAt;
  return (
    <main className="board bs-page">
      <header className="bs-page-head">
        <p className="bs-eyebrow">
          <Link href="/payers">← all payers</Link>
        </p>
        <h1>
          Payer {shortAddress(record.address)}
          {record.role ? <span className="bs-payer-role-inline"> · {record.role}</span> : null}
        </h1>
        <p>
          <PayerTypeField record={record} />
        </p>
      </header>

      {fixture ? (
        <p className="bs-callout bs-fixture-notice" data-fixture-notice>
          <strong>Fixture view.</strong> This record comes from the labelled fixture set (<code>PAYER_FIXTURES=1</code>),
          not an on-chain read.
        </p>
      ) : null}

      <p className="bs-callout">{PAYER_TYPE_RULE}</p>

      <div className="bs-seller-card">
        <section className="bs-section" aria-labelledby="payer-facts-heading">
          <h2 id="payer-facts-heading">The payer</h2>
          <dl className="bs-kv">
            <div>
              <dt>Address</dt>
              <dd>
                <a href={BASESCAN_ADDRESS(record.address)} target="_blank" rel="noopener noreferrer">
                  {record.address}
                </a>
              </dd>
            </div>
            <div>
              <dt>Type</dt>
              <dd>{payerKindLabel(record.kind)}</dd>
            </div>
            {record.kind !== "eoa" ? (
              <div>
                <dt>{record.kind === "contract" ? "Contract" : "Delegate"}</dt>
                <dd>
                  {record.kind === "eip7702" && record.delegate ? (
                    <>
                      <a href={BASESCAN_ADDRESS(record.delegate)} target="_blank" rel="noopener noreferrer">
                        {record.delegate}
                      </a>
                      <br />
                    </>
                  ) : null}
                  {delegateCell(record)}
                </dd>
              </div>
            ) : null}
            {record.kind === "eip7702" ? (
              <div>
                <dt>Account keys</dt>
                <dd>{record.keyCount === null ? "unreadable on this delegate" : `${record.keyCount} extra key${record.keyCount === 1 ? "" : "s"}`}</dd>
              </div>
            ) : null}
            {rootKeySentence(record) ? (
              <div>
                <dt>Root key</dt>
                <dd>{rootKeySentence(record)}</dd>
              </div>
            ) : null}
            <div>
              <dt>Read</dt>
              <dd>
                {readAt} · {snapshot.chain}
              </dd>
            </div>
          </dl>
        </section>

        <section className="bs-section" aria-labelledby="payer-keys-heading">
          <h2 id="payer-keys-heading">Key state</h2>
          {record.kind === "eip7702" ? (
            <PayerKeyList record={record} />
          ) : (
            <p className="bs-prose">
              {record.kind === "contract"
                ? "A contract has no EIP-7702 delegation designator and no Calibur key list to read. Its identity is the contract and its verification status."
                : "An EOA has no code, so there is no 7702 delegation and no account key list to read."}
            </p>
          )}
        </section>
      </div>

      <section className="bs-section" aria-labelledby="payer-method-heading">
        <h2 id="payer-method-heading">How this was read</h2>
        <div className="bs-prose">
          <p>{IMPORTANT_SOURCE_NOTE}</p>
          <p>
            Snapshot source: {snapshot.source ?? "the payer probe"} · measured {snapshot.measuredAt}
            {snapshot.rpc ? ` · RPC ${snapshot.rpc}` : ""}.
          </p>
          <p>
            <Link href="/method">How the board&apos;s measurements work →</Link>
          </p>
        </div>
      </section>
    </main>
  );
}
