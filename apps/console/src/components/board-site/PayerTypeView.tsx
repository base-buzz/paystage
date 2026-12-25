import Link from "next/link";
import { BASESCAN_ADDRESS } from "@/lib/board-model";
import {
  delegateCell,
  formatKey,
  keysSentence,
  payerKindLabel,
  payerTypeField,
  shortAddress,
  type PayerTypeRecord,
  type PayerTypesSnapshot,
} from "@/lib/payer-types";

/** The 402board payer-type field, with the delegate and the key state in one sentence. */
export function PayerTypeField({ record }: { record: PayerTypeRecord }) {
  return (
    <span className="bs-payer-type-field" data-payer-type={payerTypeField(record)} data-key-state={record.keyState}>
      {payerTypeField(record)}
    </span>
  );
}

/** The top-payers table: one row per measured payer, naming the delegate/contract and the key count. */
export function PayerTypeTable({
  snapshot,
  fixture = false,
}: {
  snapshot: PayerTypesSnapshot;
  fixture?: boolean;
}) {
  return (
    <div className="bs-payer-table-wrap">
      <table className="bs-payer-table" data-payer-table>
        <thead>
          <tr>
            <th scope="col">Payer</th>
            <th scope="col">Type</th>
            <th scope="col">Delegate / contract</th>
            <th scope="col">Account keys</th>
          </tr>
        </thead>
        <tbody>
          {snapshot.payerRecords.map((record) => (
            <tr key={record.address} data-payer={record.address} data-payer-type={payerTypeField(record)}>
              <td data-label="Payer">
                <Link className="bs-payer-address" href={`/payer/${record.address}`}>
                  {shortAddress(record.address)}
                </Link>
                <span className="bs-payer-role">{record.role ?? (fixture ? "fixture payer" : "measured payer")}</span>
                <a
                  className="bs-payer-basescan"
                  href={BASESCAN_ADDRESS(record.address)}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  Basescan ↗
                </a>
              </td>
              <td data-label="Type">
                <span className={`bs-payer-kind bs-payer-kind-${record.kind}`}>{payerKindLabel(record.kind)}</span>
              </td>
              <td data-label="Delegate / contract">{delegateCell(record)}</td>
              <td data-label="Account keys">
                <span
                  className={`bs-payer-keys bs-payer-keys-${record.keyState}`}
                  data-key-state={record.keyState}
                >
                  {keysSentence(record)}
                </span>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** The detail view's key table: each registered extra key's type, expiry, admin bit and public-key prefix. */
export function PayerKeyList({ record }: { record: PayerTypeRecord }) {
  if (record.kind !== "eip7702") return null;
  if (record.keyState === "root-key-only") {
    return (
      <p className="bs-prose bs-payer-root-only" data-root-key-only>
        <strong>0 extra keys (root key only).</strong> The root key is the account itself — its own EOA key
        {record.rootKey ? ` (${record.rootKey.isAdmin ? "admin" : "non-admin"}, ${record.rootKey.expiration ?? "no expiry"})` : ""}
        . No service signer, WebAuthn key or other extra key is registered.
      </p>
    );
  }
  if (record.keyState === "unreadable" || record.keyCount === null) {
    return (
      <p className="bs-prose">
        Key count not readable on this delegate. This delegate exposes no Calibur-style <code>keyCount()</code> /{" "}
        <code>keyAt(i)</code>, so we do not infer a root key here.
      </p>
    );
  }
  return (
    <div className="bs-payer-key-block">
      <p className="bs-prose">
        <strong>
          {record.keyCount} {record.keyCount === 1 ? "extra key" : "extra keys"}
        </strong>{" "}
        registered beyond the root{record.rootKey ? ` — ${record.rootKey.isAdmin ? "admin" : "non-admin"}, ${record.rootKey.expiration ?? "no expiry"}` : ""}.
        Each key is listed by type and expiry; an extra key is a state, not a safety verdict.
      </p>
      <div className="board-table-wrap">
        <table className="bs-payer-key-table" data-key-table>
          <thead>
            <tr>
              <th scope="col">#</th>
              <th scope="col">Key type</th>
              <th scope="col">Expiry</th>
              <th scope="col">Admin</th>
              <th scope="col">Public key</th>
            </tr>
          </thead>
          <tbody>
            {record.keys.map((key) => (
              <tr key={key.keyHash}>
                <td>{key.index}</td>
                <td>{key.keyType}</td>
                <td>{key.expiration ?? "no expiry"}</td>
                <td>{key.isAdmin ? "yes" : "no"}</td>
                <td className="bs-payer-pubkey">{key.publicKey}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {record.keys.length > 0 ? (
        <p className="board-note">Key detail: {record.keys.map(formatKey).join("; ")}.</p>
      ) : null}
    </div>
  );
}
