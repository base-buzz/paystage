import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

/**
 * `@paystage/preflight` decides locally, with no key and no network call. The evaluator's
 * published claim is that it works offline; the build guard for that claim is this test, which
 * fails if any evaluator source reaches for fetch/HTTP or names a hosted route. A behavioural
 * integration test alone would not catch a call added later on a path the fixtures do not take.
 *
 * The paid wallet-observation route (#1277) is a read the hosted API sells. The evaluator must
 * never call it: a preflight verdict is computed from the local policy and shipped lists.
 */
const PACKAGE = fileURLToPath(new URL("..", import.meta.url));

function sourceFiles(directory: string): string[] {
  const files: string[] = [];
  for (const entry of readdirSync(directory)) {
    const path = join(directory, entry);
    if (statSync(path).isDirectory()) files.push(...sourceFiles(path));
    else if (path.endsWith(".ts")) files.push(path);
  }
  return files;
}

describe("the standalone evaluator stays local and keyless", () => {
  it("has no network call or HTTP client import in src/", () => {
    const offenders = sourceFiles(join(PACKAGE, "src")).filter((path) => {
      const text = readFileSync(path, "utf8");
      return (
        /\bfetch\s*\(/.test(text) ||
        /node:(?:http|https|net|dns|tls)/.test(text) ||
        /from\s+["'](?:https?|node:http|node:net|node:dns)/.test(text) ||
        /XMLHttpRequest|WebSocket/.test(text)
      );
    });
    expect(offenders).toEqual([]);
  });

  it("never calls the hosted wallet-observation route", () => {
    const offenders = sourceFiles(join(PACKAGE, "src")).filter((path) =>
      /\/v1\/intel402\/wallet/.test(readFileSync(path, "utf8")),
    );
    expect(offenders).toEqual([]);
  });
});
