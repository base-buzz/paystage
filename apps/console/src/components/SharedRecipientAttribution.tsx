import {
  BUYER_SIDE_RULE,
  SHARED_UNATTRIBUTED_LABEL,
  X402SCAN_BUYERS_URL,
  X402SCAN_BUYER_LIST_DATE,
  attributionSentence,
  classifyRecipient,
} from "@/lib/market-transfer-attribution";

/**
 * #1864 — a shared recipient is never one host's seller row on chain.
 *
 * The notice uses the pure recipient classifier, so it cannot key on the settler, nonce or token
 * sender. The x402scan buyer side is linked and dated; the committed repo carries no buyer list,
 * so no per-transfer buyer attribution is invented here.
 */
export function SharedRecipientUnattributedNotice({
  address,
  tone = "console",
}: {
  address: string;
  tone?: "console" | "board";
}) {
  const result = classifyRecipient(address);
  if (result.kind !== "shared") return null;
  const className =
    tone === "board"
      ? "bs-callout"
      : "mt-4 rounded border border-amber-600/30 bg-amber-500/[0.08] p-4";
  return (
    <section
      className={className}
      data-shared-recipient-unattributed={result.recipient}
      data-transfer-attribution-kind={result.kind}
      data-transfer-attribution-key="recipient"
    >
      <p className={tone === "board" ? "" : "text-xs font-bold uppercase tracking-wide text-ink/60"}>
        <strong>Shared payee — {SHARED_UNATTRIBUTED_LABEL}</strong>
      </p>
      <p className={tone === "board" ? "scan-window" : "mt-1 text-sm leading-relaxed text-ink/80"} data-shared-recipient-sentence>
        {attributionSentence(result)}
      </p>
      <p className={tone === "board" ? "scan-window" : "mt-1 text-[11px] leading-snug text-ink/55"} data-shared-recipient-buyer-side-rule>
        {BUYER_SIDE_RULE}{" "}
        <a href={X402SCAN_BUYERS_URL} target="_blank" rel="noopener noreferrer">
          x402scan buyer list
        </a>{" "}
        (read {X402SCAN_BUYER_LIST_DATE}).
      </p>
    </section>
  );
}
