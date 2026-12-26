/**
 * The dashboard, reached from every property (#1633).
 *
 * One account has one dashboard, and it is served by this Next app (the console Worker) because
 * that is where the account layer, the SIWE session and the usage rows already live (#1631) and
 * where the shadcn stack lives (#1633). Each property links here from its own top nav; no property
 * runs a second copy of the page or a second account lookup.
 *
 * Two doors, one account:
 *   - a key: `Authorization: Bearer psk_…`, or the key pasted into the dashboard's own form;
 *   - a session: the sealed SIWE cookie, which reaches the account the wallet has claimed.
 *
 * The path is the same on every host and is never rewritten per host, so
 * `/developers/dashboard` on 402board.com and on paystage.xyz render the same account.
 */
export const DASHBOARD_PATH = "/developers/dashboard" as const;

/**
 * The one path, used for every link. There is deliberately no `/dashboard` shorthand: the admin
 * host already owns that path in the `(admin)` route group, and Next refuses two pages that
 * resolve to the same path. `/developers/dashboard` is unambiguous on every host.
 */

/** The hosts that carry the dashboard link in their navigation. The six public developer properties. */
export const DASHBOARD_PROPERTIES = [
  "paystage.xyz",
  "402board.com",
  "intel402.xyz",
  "the402pump.fun",
  "vouchguard.app",
  "mint402.xyz",
] as const;

/**
 * Where a request to the dashboard came from, so the page can say who it is reading for.
 * `query` is a pasted key (the form); `header` is a key on the request; `session` is the cookie.
 */
export type DashboardDoor =
  | { via: "header" }
  | { via: "query" }
  | { via: "session" }
  | { via: "none" };
