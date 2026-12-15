import { describe, expect, it } from "vitest";
import { config } from "@/middleware";

/**
 * #1199: the admin host's allowlist 404s every path it does not name, so the icons and lockup
 * served from public/ must bypass the middleware matcher or the sidebar brand is a broken image.
 */
describe("admin shell static assets", () => {
  const matcher = new RegExp(`^${config.matcher[0]}$`);

  it("lets the favicon and lockup through on every host", () => {
    for (const path of ["/favicon.svg", "/favicon.ico", "/mark-lockup.svg", "/apple-touch-icon.png", "/icon-512.png"]) {
      expect(matcher.test(path), `${path} should bypass middleware`).toBe(false);
    }
  });

  it("still gates the admin and property routes", () => {
    for (const path of ["/", "/prospects", "/sellers", "/costs", "/signin", "/backlog"]) {
      expect(matcher.test(path), `${path} should be matched by middleware`).toBe(true);
    }
  });
});
