/**
 * The organic-bar host list, with reachability and the contact channel where one exists (#1883).
 *
 * The bar is the one `docs/state/buyer-list.json` uses, recomputed on the 2026-12-20 market
 * snapshot: 7-day income >= $23.33, at least 3 buyers, average payment >= $0.001, and no
 * `largeValueAddress` flag. 124 of 6,081 hosts clear it. Every figure here is read from
 * `organic-hosts.generated.json`, written by `scripts/gen-organic-hosts.mjs`; this module
 * types none.
 *
 * Three states, kept apart rather than collapsed into "reachable":
 *   - serves, with a contact signal  (mailto / X / contact page / Discord)
 *   - serves, with no signal          (a page that does not say how to reach its owner)
 *   - no root page                     (404, 402, 403, or no answer)
 *
 * A signal is a hint read from the root page, not a verified address book: `contact-page` is
 * the word "contact", not a form that was submitted, and no message is ever sent from here.
 *
 * Same-operator hosts are grouped by their single swept payTo when they have one, and by the
 * registrable-domain operator rule otherwise (`operatorOf`), so two hostnames of one business
 * are one row group, not two sellers.
 */
import generated from "@/lib/organic-hosts.generated.json";
import { operatorOf } from "@/lib/market-operators";

export type ContactChannel = "mailto" | "x" | "contact-page" | "discord";

export interface ContactSignal {
  type: ContactChannel;
  value: string;
  /** The page the signal was read from. */
  url: string;
}

export interface OrganicHostRow {
  host: string;
  income7dUsd: number;
  payers7d: number;
  transfers7d: number;
  status: number | null;
  serves: boolean;
  error: string | null;
  rootUrl: string;
  finalUrl: string | null;
  signals: ContactSignal[];
  channels: ContactChannel[];
  payee: string | null;
}

export interface OrganicHostsView {
  schema: string;
  at: string;
  probeAt: string;
  bar: { income7dUsdMin: number; payers7dMin: number; avgPaymentMin: number; excludeLargeValueAddress: boolean };
  snapshot: { date: string; file: string; sha256: string; rows: number };
  probe: { file: string; at: string; method: string };
  summary: {
    hosts: number;
    serves: number;
    anySignal: number;
    mailto: number;
    x: number;
    contactPage: number;
    discord: number;
    servesNoSignal: number;
    noRoot: number;
    noRootCounts: Record<string, number>;
    withPayee: number;
  };
  rows: OrganicHostRow[];
}

export const ORGANIC_HOSTS = generated as unknown as OrganicHostsView;

/** One label per signal, in a fixed order so a row's channel list does not reorder between builds. */
export const CHANNEL_ORDER: ContactChannel[] = ["mailto", "x", "contact-page", "discord"];

export const CHANNEL_LABELS: Record<ContactChannel, string> = {
  mailto: "email",
  x: "X",
  "contact-page": "contact page",
  discord: "Discord",
};

export type Reachability = "signal" | "serves-no-signal" | "no-root";

/** The three states. A row is in exactly one of them. */
export function reachabilityOf(row: OrganicHostRow): Reachability {
  if (!row.serves) return "no-root";
  return row.channels.length > 0 ? "signal" : "serves-no-signal";
}

export const REACHABILITY_LABELS: Record<Reachability, string> = {
  signal: "contact signal",
  "serves-no-signal": "serves, no signal",
  "no-root": "no root page",
};

/** What the root answered, in one cell: the status, or the network error when there was no answer. */
export function rootStatusLabel(row: OrganicHostRow): string {
  if (row.serves) return `serves · HTTP ${row.status}`;
  if (row.status !== null) return `HTTP ${row.status}`;
  return row.error ?? "no answer";
}

/** The channel values a row carries, one per channel, in CHANNEL_ORDER. */
export function channelValues(row: OrganicHostRow): { channel: ContactChannel; label: string; value: string; url: string }[] {
  return CHANNEL_ORDER.filter((channel) => row.channels.includes(channel)).map((channel) => {
    const signal = row.signals.find((entry) => entry.type === channel)!;
    return { channel, label: CHANNEL_LABELS[channel], value: signal.value, url: signal.url };
  });
}

/** A short address for a payee group heading; the full address stays in the row data. */
export function shortAddress(address: string): string {
  return address.length > 12 ? `${address.slice(0, 6)}…${address.slice(-4)}` : address;
}

export interface OrganicHostGroup {
  /** `payee:0x…` when a sweep payTo joins the hosts, else `operator:<registrable domain>`. */
  key: string;
  label: string;
  kind: "payee" | "operator";
  rows: OrganicHostRow[];
  income7dUsd: number;
}

/**
 * Group the hosts that are one business. The payee is the stronger join (one wallet, many
 * hostnames); the operator rule catches the rest. Rows keep the view's income order inside a group.
 */
export function groupOrganicHosts(rows: readonly OrganicHostRow[]): OrganicHostGroup[] {
  const groups = new Map<string, OrganicHostGroup>();
  for (const row of rows) {
    const key = row.payee ? `payee:${row.payee}` : `operator:${operatorOf(row.host)}`;
    const group = groups.get(key) ?? {
      key,
      label: row.payee ? `payee ${shortAddress(row.payee)}` : operatorOf(row.host),
      kind: row.payee ? "payee" : "operator",
      rows: [],
      income7dUsd: 0,
    };
    group.rows.push(row);
    group.income7dUsd += row.income7dUsd;
    groups.set(key, group);
  }
  return [...groups.values()].sort((a, b) => b.income7dUsd - a.income7dUsd || a.key.localeCompare(b.key));
}

/** The summary line, with every count named so a reader can check it against the table. */
export function reachabilitySentence(view: OrganicHostsView): string {
  const s = view.summary;
  return (
    `${s.hosts} hosts clear the ${view.at} bar: ${s.serves} serve a root page and ${s.noRoot} do not ` +
    `(${Object.entries(s.noRootCounts)
      .sort((a, b) => b[1] - a[1])
      .map(([status, count]) => `${count} ${status}`)
      .join(", ")}). ` +
    `${s.anySignal} carry a contact signal (${s.mailto} email, ${s.x} X, ${s.contactPage} contact page, ${s.discord} Discord); ` +
    `${s.servesNoSignal} serve with none.`
  );
}

/** The summary count for one channel, so a page never indexes the summary by a guessed key. */
export function channelCount(view: OrganicHostsView, channel: ContactChannel): number {
  switch (channel) {
    case "mailto":
      return view.summary.mailto;
    case "x":
      return view.summary.x;
    case "contact-page":
      return view.summary.contactPage;
    case "discord":
      return view.summary.discord;
  }
}
