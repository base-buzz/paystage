import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { GET as configGet } from "@/app/api/siwe/config/route";
import { reownProjectId, siweMobileEnabled } from "@/lib/siwe-env";

/**
 * #1738 — the mobile wallet path's configuration.
 *
 * The project id is public (it travels in every WalletConnect URI), but it must be resolved on the
 * server: a client module that read `process.env` could disagree with the server render (React #418,
 * `check-client-env`). These tests pin the reader, the route, and the "off" answer.
 */
describe("the Reown project id is server configuration with a named off switch", () => {
  const env = process.env;
  beforeEach(() => {
    process.env = { ...env };
    delete process.env.REOWN_PROJECT_ID;
    delete process.env.SIWE_MOBILE_ENABLED;
  });
  afterEach(() => {
    process.env = env;
  });

  it("is absent by default, so nothing pretends a mobile path exists", async () => {
    expect(reownProjectId()).toBe("");
    expect(siweMobileEnabled()).toBe(false);
    const body = await (await configGet()).json();
    expect(body.projectId).toBe("");
    expect(body.logoutPath).toBe("/api/siwe/logout");
    expect(body.appName).toBe("PayStage");
  });

  it("returns the id once the deployment sets it, and SIWE_MOBILE_ENABLED=0 turns it off", async () => {
    process.env.REOWN_PROJECT_ID = "  0123456789abcdef0123456789abcdef  ";
    expect(reownProjectId()).toBe("0123456789abcdef0123456789abcdef");
    expect(siweMobileEnabled()).toBe(true);
    expect((await (await configGet()).json()).projectId).toBe("0123456789abcdef0123456789abcdef");
    process.env.SIWE_MOBILE_ENABLED = "0";
    expect(siweMobileEnabled()).toBe(false);
    expect((await (await configGet()).json()).projectId).toBe("");
  });

  it("is never cached: a changed deployment value is read on the next request", async () => {
    process.env.REOWN_PROJECT_ID = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
    const first = await configGet();
    expect(first.headers.get("cache-control")).toBe("no-store");
    process.env.REOWN_PROJECT_ID = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";
    expect((await (await configGet()).json()).projectId).toBe("bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb");
  });
});
