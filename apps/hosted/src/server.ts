#!/usr/bin/env node
/**
 * The API on Node (#migration step 2).
 *
 * `index.ts` exports the Workers shape `{ fetch, scheduled }`. This file serves the **same app** on a plain Node process, which is what
 * lets the properties leave Workers without a second implementation: one Hono app, two hosts, and the app has no idea which one it is on.
 *
 * Three things the Workers runtime provided and a container does not:
 *
 *  1. **an ExecutionContext.** `waitUntil` is optional-chained everywhere in this app, so on Node those promises would have been dropped
 *     silently — the exact bug `intel402.ts` records from a month of missing rows. The shim here keeps them alive **and tracks them**, so a
 *     shutdown waits for the work instead of cutting it (a promise that outlives the process is a container that will not restart cleanly).
 *  2. **a cron.** There is none. `scheduled()` is *deliberately not run here*: the heartbeat stays on the Workers cron until cutover, and
 *     this file says so on every boot rather than leaving a silently dead scheduler for someone to find in a week.
 *  3. **a stable health path.** `/health` already exists (it reports telemetry wiring); `HEALTHCHECK_ROUTE` adds the **build SHA** so a
 *     platform health check can tell a rollback from a redeploy.
 */
import { serve } from "@hono/node-server";
import { createApp } from "./app.js";
import type { Bindings } from "./env.js";

/** The environment the Workers `env` object used to be. Plain strings and undefined, which is all `Bindings` ever was. */
function bindingsFromProcess(): Bindings {
  const env: Record<string, string | undefined> = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (typeof value === "string") env[key] = value;
  }
  return env as unknown as Bindings;
}

/**
 * Track outstanding `waitUntil` work so shutdown can wait for it.
 *
 * A no-op `waitUntil` is worse than none: it looks like the work is scheduled and the process exits before it runs. This one runs the
 * promise and holds it in a set until it settles, so `SIGTERM` drains rather than truncates.
 */
function makeContext(port: number): { ctx: ExecutionContext; drain: () => Promise<void> } {
  const outstanding = new Set<Promise<unknown>>();
  const ctx = {
    waitUntil(promise: Promise<unknown>) {
      const tracked = Promise.resolve(promise).catch((error) => {
        console.error(`server: a waitUntil task failed — ${String(error?.message ?? error).slice(0, 120)}`);
      });
      outstanding.add(tracked);
      void tracked.finally(() => outstanding.delete(tracked));
    },
    passThroughOnException() {
      /* nothing to pass through to: Node has no platform error page */
    },
    props: {},
    // The Workers types carry more fields than anything in this app reads; the cast is deliberate and narrow.
  } as unknown as ExecutionContext;
  return {
    ctx,
    drain: async () => {
      const pending = [...outstanding];
      if (pending.length === 0) return;
      console.log(`server: draining ${pending.length} background task(s) before exit`);
      await Promise.allSettled(pending);
    },
  };
}

const port = Number(process.env.PORT ?? 8080);
const env = bindingsFromProcess();
const { ctx, drain } = makeContext(port);
const app = createApp(env);

/**
 * The build identity a platform health check needs, taken from the same env the console uses so the two agree or the difference is visible.
 */
const BUILD_SHA = process.env.BUILD_SHA ?? process.env.COMMIT_SHA ?? process.env.SOURCE_COMMIT ?? "unknown";
const started = Date.now();

const server = serve(
  {
    port,
    fetch: (request: Request) => app.fetch(request, env, ctx),
  },
  (info) => {
    console.log(`server: api listening on :${info.port} · build ${BUILD_SHA}`);
    console.log("server: scheduled() is NOT run here — the heartbeat stays on the Workers cron until cutover");
  },
);

/** A platform health check wants one stable path that is not a paid route. `/health` stays the app's own; this adds the build identity. */
app.get("/healthz", (c) =>
  c.json({ ok: true, build: BUILD_SHA, uptimeSeconds: Math.round((Date.now() - started) / 1000) }),
);

for (const signal of ["SIGTERM", "SIGINT"] as const) {
  process.on(signal, () => {
    console.log(`server: ${signal} — draining, then exiting`);
    void drain().finally(() => {
      server.close(() => process.exit(0));
      // A stuck socket must not hold the container open forever; the platform will SIGKILL after its own grace period.
      setTimeout(() => process.exit(0), 8000).unref();
    });
  });
}
