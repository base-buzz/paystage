/**
 * Backlog #941 — a visible verdict chip for a network row.
 *
 * The chip is text, not a colour: "testnet" and "unclassified" are words a reader can search for and a screen reader
 * announces. Mainnet rows get no chip, because mainnet is the default the totals already describe.
 */
import type { CSSProperties } from "react";
import { classifyNetwork } from "@/lib/network-classification";

const CHIP_STYLE: CSSProperties = {
  display: "inline-block",
  marginLeft: 8,
  padding: "1px 7px",
  borderRadius: 999,
  border: "1px solid currentColor",
  fontSize: 10.5,
  fontWeight: 650,
  letterSpacing: "0.06em",
  textTransform: "uppercase",
  verticalAlign: "1px",
};

export function NetworkVerdictChip({ network }: { network: string }) {
  const classification = classifyNetwork(network);
  if (classification === null || classification.verdict === "mainnet") return null;
  const label = classification.verdict;
  return (
    <span
      data-network-verdict={classification.verdict}
      title={`${classification.name} — ${classification.source} (read ${classification.readOn})`}
      style={CHIP_STYLE}
    >
      {label}
    </span>
  );
}
