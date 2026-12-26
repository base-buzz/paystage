/**
 * The dashboard's place in each property's navigation (#1633).
 *
 * One account dashboard is served for all six properties, at one path on the console host that
 * every property is served by: `/developers/dashboard`. Each property's own nav carries that
 * link, and this module is the one list it derives from, so a property cannot be added to the
 * offers or the account layer and forgotten in the navigation.
 *
 * The link is absolute to the console host on purpose. On `402board.com` or `vouchguard.app` a
 * relative `/developers/dashboard` would be a path on *that* host, and the dashboard is not built
 * six times; it is one page that answers on every host that reaches this Worker.
 */
export const DASHBOARD_HOST = "https://paystage.xyz";

/** The nav entry each property gets. `label` is what a visitor reads. */
export const DASHBOARD_NAV = {
  label: "Dashboard",
  href: `${DASHBOARD_HOST}/developers/dashboard`,
} as const;

/**
 * The dashboard URL for a property's own host, carrying the property so the page can pitch the
 * offers of the property the reader came from. The host is always the console host.
 */
export function dashboardHrefFor(property: string | null | undefined): string {
  if (!property) return DASHBOARD_NAV.href;
  return `${DASHBOARD_NAV.href}?property=${encodeURIComponent(property)}`;
}
