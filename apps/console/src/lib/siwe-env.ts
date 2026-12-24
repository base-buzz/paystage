/**
 * The wallet path's server-side configuration (#1738).
 *
 * One reader so the page, the route and any check agree on the names: `REOWN_PROJECT_ID` is the
 * public Reown/WalletConnect project id (not a secret — it travels in every WC URI), and
 * `SIWE_MOBILE_ENABLED=0` turns the AppKit door off without a code change.
 */
export const REOWN_PROJECT_ID_ENV = "REOWN_PROJECT_ID";
export const SIWE_MOBILE_ENABLED_ENV = "SIWE_MOBILE_ENABLED";

export function reownProjectId(env: Record<string, string | undefined> = process.env): string {
  return (env[REOWN_PROJECT_ID_ENV] ?? "").trim();
}

/** The mobile (WalletConnect) door is on when a project id exists and nothing disabled it. */
export function siweMobileEnabled(env: Record<string, string | undefined> = process.env): boolean {
  if (reownProjectId(env).length === 0) return false;
  return (env[SIWE_MOBILE_ENABLED_ENV] ?? "1").trim() !== "0";
}
