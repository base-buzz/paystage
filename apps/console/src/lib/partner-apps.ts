/**
 * AX1 Console partner apps on 402board (#1545).
 *
 * R453 read `https://console.ax1.vc/llms.txt` (2026-12-17): "Partner apps in the Console: BlockRun, sport.fun,
 * Upshot, Clash of Coins." In the R241 seven-day Base USDC window, 449 of 478 x402.clashofcoins.com payers also
 * pay AX1 (93.9%), while every other provider overlaps AX1 at most 2.03% (2.0% to one decimal). The two payees
 * are different, so this is a shared Console base, not a reseller or proxy and not a second independent seller.
 *
 * The committed snapshot is shared with the ops artefact `docs/state/ax1-console-cohort-2026-12-17.json`;
 * `bin/check-ax1-console-cohort.mjs` refuses a copy that names Clash of Coins as a bare seller and checks this
 * handoff byte-for-byte. Nothing here queries the network at request time.
 */
import raw from "./partner-apps.generated.json";

export interface PartnerApp {
  host: string;
  name: string;
  label: string;
  console: string;
  consoleHosts: string[];
  payees: string[];
  consolePayees: string[];
  distinctPayees: boolean;
  payers: number;
  sharedPayers: number;
  sharedPct: number;
  otherProviderMaxPct: number;
  sharedPayersSentence: string;
  cohort: string;
  cohortLabel: string;
}

export interface PartnerAppCohortMember {
  host: string;
  role: string;
  label?: string;
}

export interface PartnerAppCohort {
  id: string;
  label: string;
  console: string;
  members: PartnerAppCohortMember[];
  independentSellerCount: number;
  note: string;
}

export interface PartnerAppsSnapshot {
  schema: string;
  measuredOn: string;
  relation: {
    quote: string;
    source: string;
    readAt: string;
    console: string;
    partnerAppsNamed: string[];
  };
  partnerApps: PartnerApp[];
  cohorts: PartnerAppCohort[];
}

interface RawSnapshot {
  schema: string;
  measuredOn: string;
  claim: {
    partnerAppLabel: string;
    console: string;
    consoleHosts: string[];
    partnerAppHost: string;
    partnerAppName: string;
    sharedPayers: number;
    partnerPayers: number;
    sharedPct: number;
    otherProviderMaxPct: number;
    payeesDifferent: boolean;
    sharedPayersSentence: string;
  };
  relation: PartnerAppsSnapshot["relation"];
  payees: {
    ax1: { hosts: string[]; payees: string[] };
    clashofcoins: { hosts: string[]; payees: string[] };
  };
  cohorts: PartnerAppCohort[];
}

const source = raw as unknown as RawSnapshot;
const primaryCohort = source.cohorts.find((entry) => entry.id === "ax1-console") ?? source.cohorts[0];

export const PARTNER_APPS: PartnerAppsSnapshot = {
  schema: source.schema,
  measuredOn: source.measuredOn,
  relation: source.relation,
  partnerApps: [
    {
      host: source.claim.partnerAppHost,
      name: source.claim.partnerAppName,
      label: source.claim.partnerAppLabel,
      console: source.claim.console,
      consoleHosts: source.claim.consoleHosts,
      payees: source.payees.clashofcoins.payees,
      consolePayees: source.payees.ax1.payees,
      distinctPayees: source.claim.payeesDifferent,
      payers: source.claim.partnerPayers,
      sharedPayers: source.claim.sharedPayers,
      sharedPct: source.claim.sharedPct,
      otherProviderMaxPct: source.claim.otherProviderMaxPct,
      sharedPayersSentence: source.claim.sharedPayersSentence,
      cohort: primaryCohort.id,
      cohortLabel: primaryCohort.label,
    },
  ],
  cohorts: source.cohorts,
};

const cleanHost = (host: string) => host.trim().toLowerCase();

/** The partner-app record for a host, or null when the host is an ordinary seller. */
export function partnerAppForHost(host: string): PartnerApp | null {
  const clean = cleanHost(host);
  return PARTNER_APPS.partnerApps.find((app) => cleanHost(app.host) === clean) ?? null;
}

/** A partner app found by any of its payees (the treasury or the manifest agent wallet). */
export function partnerAppForPayee(payee: string): PartnerApp | null {
  const clean = payee.trim().toLowerCase();
  return PARTNER_APPS.partnerApps.find((app) => app.payees.some((value) => value.toLowerCase() === clean)) ?? null;
}

/** Partner apps that name this host as their Console. */
export function partnerAppsForConsoleHost(host: string): PartnerApp[] {
  const clean = cleanHost(host);
  return PARTNER_APPS.partnerApps.filter((app) => app.consoleHosts.some((value) => cleanHost(value) === clean));
}

/**
 * The cohort key a host counts under. AX1 Console's partner apps return their Console's cohort id, so a count
 * over hosts collapses the console and its partner apps into one independent seller cohort instead of two.
 */
export function cohortKeyForHost(host: string): string {
  const clean = cleanHost(host);
  const app = partnerAppForHost(clean);
  if (app) return app.cohort;
  const cohort = PARTNER_APPS.cohorts.find((entry) => entry.members.some((member) => cleanHost(member.host) === clean));
  return cohort ? cohort.id : clean;
}

/** Host listings versus independent seller cohorts, with partner apps counted in their Console's cohort once. */
export function countSellerCohorts(hosts: readonly string[]): { hostListings: number; cohorts: number; collapsed: number } {
  const unique = new Set(hosts.map(cleanHost));
  const keys = new Set([...unique].map(cohortKeyForHost));
  return { hostListings: unique.size, cohorts: keys.size, collapsed: unique.size - keys.size };
}

export function partnerAppBadge(host: string): string | null {
  return partnerAppForHost(host)?.label ?? null;
}

/** The label plus the shared-payer number, in one sentence, for a host that is a partner app. */
export function partnerAppSentence(host: string): string | null {
  const app = partnerAppForHost(host);
  if (!app) return null;
  return `${app.label} — ${app.sharedPayersSentence}`;
}

/** The relation stated in the Console's own docs, quoted with its source and read date. */
export function partnerAppRelationSentence(): string {
  return `“${PARTNER_APPS.relation.quote}” — ${PARTNER_APPS.relation.source} (read ${PARTNER_APPS.relation.readAt})`;
}
