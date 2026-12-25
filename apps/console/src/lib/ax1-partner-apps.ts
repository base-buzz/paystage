/**
 * Clash of Coins is an AX1 Console partner app, not a second seller (#1545).
 *
 * The board counts sellers by distinct payee, which is right: Clash of Coins (`0x8b29…721d`) and
 * AX1 Console (`0x7284…299C`) are two payees and two operators. What the payee count cannot show is
 * that the two are not independent demand. In the 7-day Base USDC window to 2026-12-16, **449 of
 * Clash's 478 payers (93.9%) also paid AX1**, against **4 of BlockRun's 197 (2.03%)** and no
 * measurable overlap for sport.fun or Upshot. The AX1 Console's own `/quests` page carries the
 * "Supply Run" quest that reads `partnerName: "Clash of Coins"` and buys the $0.02
 * `ax1-hourly-resource-pack` every 60 minutes, paying AX1 a $0.01 fee per run. One agent base, one
 * demand program, two distinct payees.
 *
 * This module types the sentences and reads every figure from the committed artefact
 * `ax1-partner-apps.generated.json`; nothing here is typed into the copy. The artefact quotes the
 * ops sources it was copied from (R241, R549, R453) with their sha256, and
 * `scripts/check-ax1-partner-apps.mjs` re-derives every percentage and refuses a record whose
 * evidence is missing.
 */
import generated from "@/lib/ax1-partner-apps.generated.json";

export interface Ax1PartnerQuest {
  readFrom: string;
  readAt: string;
  title: string;
  partnerName: string;
  shareTitle: string;
  packItemId: string;
  packPriceUsdc: number;
  consoleFeeUsdc: number;
  intervalMinutes: number;
  enabled: boolean;
  paused: boolean;
}

export interface Ax1PartnerApp {
  name: string;
  host: string | null;
  payees: string[];
  operator: string;
  status: "measured" | "not-measurable";
  payers?: number;
  payersAlsoPayingConsole?: number;
  payeeDistinctFromConsole?: boolean;
  quest?: Ax1PartnerQuest;
  reason?: string;
}

export interface Ax1Console {
  name: string;
  hosts: string[];
  payee: string;
  payers: number;
  payersAlsoPayingClash: number;
  partnerListQuote: string;
  partnerListSource: string;
  partnerListReadAt: string;
}

export interface Ax1PartnerSource {
  what: string;
  path: string;
  sha256: string;
  at: string;
}

export interface Ax1PartnerAppsRecord {
  schema: string;
  at: string;
  window: {
    label: string;
    fromAt: string;
    toAt: string;
    chain: string;
    asset: string;
    unit: string;
  };
  console: Ax1Console;
  apps: Ax1PartnerApp[];
  source: Ax1PartnerSource[];
}

export const AX1_PARTNER_APPS = generated as unknown as Ax1PartnerAppsRecord;

/** The sentence this row exists for: Clash is a partner app, and the overlap is why we can say it. */
export function clashPartnerSentence(record: Ax1PartnerAppsRecord = AX1_PARTNER_APPS): string {
  const clash = record.apps.find((app) => app.name === "Clash of Coins");
  if (!clash || clash.status !== "measured" || clash.payers === undefined || clash.payersAlsoPayingConsole === undefined) {
    return "Clash of Coins is named among the AX1 Console partner apps, but this capture carries no payer overlap for it.";
  }
  return (
    `${clash.payersAlsoPayingConsole} of ${clash.payers} Clash of Coins payers (${formatPartnerShare(payerShare(clash))}) ` +
    `also pay the AX1 Console in the same 7-day window, so it is an AX1 Console partner app, not a second seller`
  );
}

/** The other providers beside it: the comparison that makes 93.9% mean something. */
export function otherPartnerSentence(record: Ax1PartnerAppsRecord = AX1_PARTNER_APPS): string {
  const measured = record.apps.filter(
    (app) => app.name !== "Clash of Coins" && app.status === "measured" && app.payers !== undefined && app.payersAlsoPayingConsole !== undefined,
  );
  const named = measured.map((app) => `${app.name} ${formatPartnerShare(payerShare(app))} (${app.payersAlsoPayingConsole} of ${app.payers})`);
  const absent = record.apps
    .filter((app) => app.status === "not-measurable")
    .map((app) => app.name);
  return (
    `Every other provider is far below it: ${named.join(", ")}` +
    (absent.length > 0 ? `; ${absent.join(" and ")} have no x402 host or payee in our data, so their overlap is not measurable` : "") +
    "."
  );
}

/** The two payees, stated as different, and the quest that links them. */
export function questSentence(record: Ax1PartnerAppsRecord = AX1_PARTNER_APPS): string {
  const clash = record.apps.find((app) => app.name === "Clash of Coins");
  const quest = clash?.quest;
  if (!clash || !quest) {
    return `The two payees are different (${shortAddress(record.console.payee)} for AX1 Console, ${shortAddress(clash?.payees[0] ?? "")} for Clash of Coins).`;
  }
  return (
    `The two payees are different (${shortAddress(record.console.payee)} for AX1 Console, ${shortAddress(clash.payees[0])} for Clash of Coins), ` +
    `and the link is a quest: the AX1 Console's ${quest.shareTitle} page (${quest.readFrom}, read ${quest.readAt}) reads ` +
    `partnerName "${quest.partnerName}" and buys the ${usd(quest.packPriceUsdc)} ${quest.packItemId} every ${quest.intervalMinutes} minutes, ` +
    `with a ${usd(quest.consoleFeeUsdc)} console fee per run${quest.enabled && !quest.paused ? "" : " (the quest is not live in this read)"}. ` +
    `One agent base executing one program is not independent demand, and it is not one operator's two front-ends either.`
  );
}

/** The share of Clash payers that also pay AX1, as the artefact derives it. */
export function payerShare(app: Ax1PartnerApp): number {
  if (app.payers === undefined || app.payers === 0 || app.payersAlsoPayingConsole === undefined) return Number.NaN;
  return app.payersAlsoPayingConsole / app.payers;
}

/**
 * A share, or "not measured" — never 0.0% for a missing denominator.
 *
 * One decimal above 10%, two below it: the row's title rounds the others to "≤2%", and BlockRun is
 * 4 of 197 = 2.03%, which 2.0% would understate and 2% would round away.
 */
export function formatPartnerShare(value: number): string {
  if (!Number.isFinite(value)) return "not measured";
  const percent = value * 100;
  return `${percent.toFixed(percent < 10 ? 2 : 1)}%`;
}

/** `0x7284…299C` for a table cell; the full address stays in the artefact and the title. */
export function shortAddress(address: string): string {
  const clean = String(address ?? "").trim();
  return clean.length > 14 ? `${clean.slice(0, 6)}…${clean.slice(-4)}` : clean;
}

/**
 * `$0.02` from the artefact's own number, never a literal in the copy. Two decimals, built by hand:
 * the card's counts are registered under their own fixture in the hostile-reader test, and a
 * locale-aware currency formatter here would only be a second way to write the same two decimals.
 */
function usd(value: number): string {
  return `$${value.toFixed(2)}`;
}

/** The window and chain, so no percentage is read against an unstated window. */
/** The unit sentence alone, for the card's window cell where the dates are their own spans. */
export function partnerWindowUnit(record: Ax1PartnerAppsRecord = AX1_PARTNER_APPS): string {
  return record.window.unit;
}

export function partnerWindowSentence(record: Ax1PartnerAppsRecord = AX1_PARTNER_APPS): string {
  return (
    `${record.window.label} · ${record.window.chain} only · ${record.window.asset} transfers · ` +
    `${record.window.fromAt} → ${record.window.toAt}. ${record.window.unit}.`
  );
}

export const PARTNER_LIMITS = [
  "A payer is a wallet address, not a buyer or a person; the overlap counts addresses that paid both payees in the window, and the chain cannot say who is behind them.",
  "Two payees mean two sellers by the board's counting unit; the partner label describes one demand program, it does not merge them into one seller or one operator.",
  "The overlap share is one dated Base window; a later window can move it, and sport.fun and Upshot cannot be measured because no x402 host or payee of theirs is in our data.",
] as const;
