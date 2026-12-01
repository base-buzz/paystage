/**
 * The environment as the Worker actually sees it (#607).
 *
 * `process.env` is populated from bindings on the Cloudflare runtime with `nodejs_compat`, and it is where a local
 * `next start` gets its `.env`. Reading the OpenNext context as well makes this work even when a binding is not mirrored
 * into `process.env`; outside the Worker (tests, a plain node process) the call throws and the `process.env` values
 * stand. Copied from `lib/ask-server.ts`, which learned this the hard way — no key is ever logged.
 */

import type { AuthEnv } from "./auth.ts";

export async function runtimeEnv(): Promise<AuthEnv> {
  const merged: AuthEnv = { ...process.env };
  try {
    const { getCloudflareContext } = await import("@opennextjs/cloudflare");
    const { env } = await getCloudflareContext({ async: true });
    for (const [name, value] of Object.entries(env as unknown as Record<string, unknown>)) {
      if (typeof value === "string") merged[name] = value;
    }
  } catch {
    // Plain Node, a unit test, or a build-time render: process.env is all there is.
  }
  return merged;
}
