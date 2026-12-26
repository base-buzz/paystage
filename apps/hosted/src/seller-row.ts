/**
 * The seller board row behind an approval card (#1179).
 *
 * An approval decision is only informed if the person can see who is about to be paid. This module
 * builds the row from the lists the evaluator actually ships — `@paystage/preflight`'s verified-payee
 * registry, curated known-drainer list, non-receivable sinks and OFAC SDN addresses — rather than from
 * a second copy of the same data or a live network call. The row records the instant it was checked
 * so a screen can state its as-of.
 *
 * Absence from a list is not a claim of safety. The deny-list labels say "no match on the shipped
 * lists"; a host not in the verified-payee registry is shown as not verified, never as verified.
 */

import {
  SANCTIONED_ADDRESSES,
  VERIFIED_PAYEES,
  isKnownDrainer,
  isNonReceivable,
  verifiedPayeeFor,
} from "@paystage/preflight";

export const EVM_ADDRESS_RE = /^0x[0-9a-fA-F]{40}$/;
const HOST_RE = /^[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?$/;

export type DenyListState = "known_drainer" | "non_receivable" | "sanctioned" | "no_match";

export interface DenyListRow {
  state: DenyListState;
  /** True when this state must not be paid; the approval route refuses to mint for it. */
  hard_deny: boolean;
  /** One short line a person can act on. */
  label: string;
  /** What was checked, including the limit: no match is not a guarantee. */
  detail: string;
}

export interface SellerBoardRow {
  host: string | null;
  service: string | null;
  payee: string;
  verified_payee: boolean;
  verified_payee_note: string;
  verified_at: string | null;
  deny_list: DenyListRow;
  /** The public 402board seller page for this payee, when there is one. */
  board_url: string | null;
  checked_at: string;
}

export type CounterpartyParse =
  | { ok: true; host: string | null; address: string | null }
  | { ok: false; detail: string };

/**
 * Read a counterparty description: either a host/URL (`api.vendor.example` or
 * `https://api.vendor.example/path`) or a 0x payee address. A URL's path is ignored for the seller
 * row; the host is what the registry is keyed by.
 */
export function parseCounterparty(raw: unknown): CounterpartyParse {
  if (typeof raw !== "string" || raw.trim() === "") {
    return { ok: false, detail: "counterparty must be a non-empty host, URL or 0x address" };
  }
  const value = raw.trim();
  if (EVM_ADDRESS_RE.test(value)) {
    return { ok: true, host: null, address: value.toLowerCase() };
  }
  let host: string;
  try {
    const url = value.includes("://") ? new URL(value) : new URL(`https://${value}`);
    host = url.hostname.toLowerCase().replace(/\.$/, "");
  } catch {
    return { ok: false, detail: `counterparty ${JSON.stringify(value)} is not a host, URL or 0x address` };
  }
  if (host === "" || !HOST_RE.test(host) || !host.includes(".")) {
    return { ok: false, detail: `counterparty ${JSON.stringify(value)} does not name a public host` };
  }
  return { ok: true, host, address: null };
}

export type CounterpartyResolution =
  | { ok: true; host: string | null; payee: string }
  | { ok: false; field: string; detail: string; fix: string };

/**
 * Resolve the counterparty to one payee address.
 *
 * A verified host supplies its registry payee; an explicit payee may be supplied for a host we have
 * never probed (it is then shown as not verified), and a mismatch with the registry is kept visible
 * rather than silently corrected. A host with neither a registry entry nor an explicit payee cannot
 * be bound in `allowed_payees`, so the request is refused before a link is ever shown.
 */
export function resolveCounterparty(rawCounterparty: unknown, rawPayee: unknown): CounterpartyResolution {
  const parsed = parseCounterparty(rawCounterparty);
  if (!parsed.ok) {
    return {
      ok: false,
      field: "counterparty",
      detail: parsed.detail,
      fix: "Send the seller host (e.g. api.vendor.example), its URL, or its 0x payee address.",
    };
  }

  let explicitPayee: string | null = null;
  if (rawPayee !== undefined && rawPayee !== null && rawPayee !== "") {
    if (typeof rawPayee !== "string" || !EVM_ADDRESS_RE.test(rawPayee.trim())) {
      return {
        ok: false,
        field: "payee",
        detail: "payee, when supplied, must be a 0x-prefixed 20-byte hex address",
        fix: "Omit payee when the counterparty host is in the verified-payee registry, or pass a 0x address.",
      };
    }
    explicitPayee = rawPayee.trim().toLowerCase();
  }

  if (parsed.address !== null) {
    const registry = VERIFIED_PAYEES.find((entry) => entry.payee.toLowerCase() === parsed.address);
    return { ok: true, host: registry?.host ?? null, payee: parsed.address };
  }

  const host = parsed.host as string;
  const registry = verifiedPayeeFor(host);
  if (registry !== undefined) {
    return {
      ok: true,
      host,
      payee: explicitPayee ?? registry.payee.toLowerCase(),
    };
  }
  if (explicitPayee !== null) {
    return { ok: true, host, payee: explicitPayee };
  }
  return {
    ok: false,
    field: "payee",
    detail: `host ${JSON.stringify(host)} is not in the shipped verified-payee registry, so its payee address is unknown`,
    fix: "Send the 0x payee address beside the host (or use the address as the counterparty) so the mandate can bind one payee.",
  };
}

export function denyListRow(payee: string): DenyListRow {
  const address = payee.toLowerCase();
  if (isKnownDrainer(address)) {
    return {
      state: "known_drainer",
      hard_deny: true,
      label: "Known-drainer list match — do not pay",
      detail: "This address is on the curated known-drainer list shipped by @paystage/preflight.",
    };
  }
  if (isNonReceivable(address)) {
    return {
      state: "non_receivable",
      hard_deny: true,
      label: "Non-receivable sink — funds are destroyed",
      detail: "This address is a burn or zero sink; a payment to it is destroyed, not received.",
    };
  }
  if (SANCTIONED_ADDRESSES.has(address)) {
    return {
      state: "sanctioned",
      hard_deny: true,
      label: "OFAC sanctions list match — do not pay",
      detail: "This address appears on the OFAC SDN list shipped by @paystage/preflight.",
    };
  }
  return {
    state: "no_match",
    hard_deny: false,
    label: "No match on the shipped deny lists",
    detail:
      "Checked the shipped known-drainer, non-receivable and OFAC sanctions lists: no match. Absence from a list is not a guarantee.",
  };
}

/**
 * Build the seller row for one counterparty.
 *
 * `resolveCounterparty` has already chosen the host and payee; this function reads the registry for
 * the verification sentence and the deny lists for the state. A registry entry whose payee differs
 * from the resolved payee is shown as not verified with the mismatch named — the screen must not let
 * a registry entry vouch for a different address.
 */
export function buildSellerRow(
  input: { host: string | null; payee: string },
  now: Date = new Date(),
): SellerBoardRow {
  const host = input.host === null ? null : input.host.toLowerCase();
  const payee = input.payee.toLowerCase();
  const registry = host === null ? undefined : verifiedPayeeFor(host);
  const registryMatches = registry !== undefined && registry.payee.toLowerCase() === payee;

  let verifiedPayee = false;
  let verifiedPayeeNote: string;
  if (registry === undefined) {
    verifiedPayeeNote =
      host === null
        ? "No host was supplied, so there is no verified-payee registry row for this address."
        : `No verified-payee registry row for ${host}.`;
  } else if (!registryMatches) {
    verifiedPayeeNote = `The verified-payee registry names a different payee for ${host}; this row does not vouch for the supplied address.`;
  } else {
    verifiedPayee = true;
    verifiedPayeeNote = `Verified payee for ${host}${registry.service && registry.service !== host ? ` (${registry.service})` : ""}${registry.verified_at ? `, checked ${registry.verified_at}` : ""}.`;
  }

  return {
    host,
    service: registryMatches ? (registry?.service ?? null) : null,
    payee,
    verified_payee: verifiedPayee,
    verified_payee_note: verifiedPayeeNote,
    verified_at: registryMatches ? (registry?.verified_at ?? null) : null,
    deny_list: denyListRow(payee),
    board_url: `https://402board.com/seller/${payee}`,
    checked_at: now.toISOString(),
  };
}
