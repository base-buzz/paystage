import registry from "./properties.json";

/**
 * The property registry and shared-header opt-in (#1259).
 *
 * A host renders no shared header unless `hosts[host].sharedNav` is explicitly `true`. 402board, the402pump.fun,
 * admin.paystage.xyz and Sift each own their chrome and stay out of the map's opt-in; mint402.xyz opts in with its
 * own brand and four links, all relative to its own host, plus the one attested PayStage attribution link.
 */
export type PropertyId = "paystage" | "mint402";
export type HostProperty = "paystage" | "mint402" | "402board" | "the402pump" | "sift402" | "admin";

export interface PropertyNavItem {
  href: string;
  label: string;
  hrefZh?: string;
  labelZh?: string;
}

export interface AttributionLink {
  label: string;
  href: string;
  marker: string;
}

export interface PropertyNavConfig {
  brand: { label: string; href: string; labelZh?: string; hrefZh?: string };
  nav: PropertyNavItem[];
  attribution: AttributionLink | null;
  wallet: boolean;
  menu: boolean;
}

interface HostEntry {
  property: HostProperty;
  sharedNav: boolean;
}

const HOSTS = (registry as { hosts: Record<string, HostEntry> }).hosts;
const PROPERTIES = (registry as { properties: Record<PropertyId, PropertyNavConfig> }).properties;

export const ALL_HOSTS = Object.keys(HOSTS);

export function normalizeHost(host: string): string {
  return host.trim().toLowerCase().replace(/:\d+$/, "");
}

export function hostEntry(host: string): HostEntry | null {
  return HOSTS[normalizeHost(host)] ?? null;
}

/**
 * The shared header's property, or `null` for a host that has not opted in.
 *
 * Default-deny is the point of the inversion: an unknown host — including a third property added to this Worker later
 * — gets no shared nav until someone adds it here with `sharedNav: true` and a property config.
 */
export function propertyForHost(host: string): PropertyId | null {
  const entry = hostEntry(host);
  if (!entry || !entry.sharedNav) return null;
  if (entry.property === "paystage" || entry.property === "mint402") return entry.property;
  return null;
}

export function navForProperty(property: PropertyId): PropertyNavConfig {
  return PROPERTIES[property];
}

export function hostsForProperty(property: HostProperty): string[] {
  return ALL_HOSTS.filter((host) => HOSTS[host].property === property);
}

/** Every host in the middleware map, for the nav guard. */
export const HOST_MAP: Readonly<Record<string, HostEntry>> = HOSTS;

export const BOARD_HOSTS = new Set(hostsForProperty("402board"));
export const PUMP_HOSTS = new Set(hostsForProperty("the402pump"));
export const MINT_HOSTS = new Set(hostsForProperty("mint402"));
export const SIFT_HOSTS = new Set(hostsForProperty("sift402"));
export const PAYSTAGE_HOSTS = new Set(hostsForProperty("paystage"));
export const ADMIN_HOST = hostsForProperty("admin")[0] ?? "admin.paystage.xyz";
