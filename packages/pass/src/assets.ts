/**
 * The Apple pass images. They are the rendered VouchGuard vault assets, copied into the package so the
 * generator works when installed outside the monorepo. `tests/pass.test.ts` compares them byte-for-byte
 * with `apps/console/public/pass/` — a copy that drifts from the renderer is the failure this guards.
 *
 * #1521 adds the `posterGeneric` background set and the @2x logo/strip pairs. The manifest and ZIP in
 * `apple.ts` include every one of these files, and the VouchGuard Worker's generated module bundles them.
 */

import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export interface PassAssets {
  icon: Buffer;
  /** 58×58 — Apple's @2x icon. */
  icon2x: Buffer;
  /** 87×87 — Apple's @3x icon. */
  icon3x: Buffer;
  logo: Buffer;
  /** 320×100 — the wordmark-free vault mark @2x. */
  logo2x: Buffer;
  strip: Buffer;
  /** 750×246 — the flat vault strip @2x. */
  strip2x: Buffer;
  /** 375×520 — the `posterGeneric` background @1x. */
  background: Buffer;
  /** 750×1040 — the `posterGeneric` background @2x. */
  background2x: Buffer;
  /** 1125×1560 — the `posterGeneric` background @3x. */
  background3x: Buffer;
}

/**
 * `packages/pass/assets` from both `src/assets.ts` and `dist/assets.js`.
 *
 * Built from `import.meta.url` + `node:path` rather than `new URL("../assets", import.meta.url)`: a bundler
 * statically resolves the `new URL` form and fails the build when the package is consumed by Next, even
 * though the app passes its assets explicitly and never reads this directory.
 */
export function defaultAssetsDir(): string {
  return resolve(dirname(fileURLToPath(import.meta.url)), "../assets");
}

export interface AssetOptions {
  /** Explicit image bytes. Supplying all of them skips the filesystem. */
  assets?: PassAssets;
  /** A directory containing every file in `PassAssets` (`icon*.png`, `logo*.png`, `strip*.png`, `background*.png`). */
  assetsDir?: string;
}

async function readAsset(dir: string, name: string): Promise<Buffer> {
  try {
    // Lazy import: a Worker passes `assets` and never needs the filesystem module.
    const { readFile } = await import("node:fs/promises");
    return await readFile(`${dir}/${name}`);
  } catch {
    throw new Error(`could not read pass asset ${name} from ${dir}; run node scripts/render-pass-assets.mjs`);
  }
}

export async function loadPassAssets(options: AssetOptions = {}): Promise<PassAssets> {
  if (options.assets) return options.assets;
  const dir = options.assetsDir ?? defaultAssetsDir();
  const [
    icon,
    icon2x,
    icon3x,
    logo,
    logo2x,
    strip,
    strip2x,
    background,
    background2x,
    background3x,
  ] = await Promise.all([
    readAsset(dir, "icon.png"),
    readAsset(dir, "icon@2x.png"),
    readAsset(dir, "icon@3x.png"),
    readAsset(dir, "logo.png"),
    readAsset(dir, "logo@2x.png"),
    readAsset(dir, "strip.png"),
    readAsset(dir, "strip@2x.png"),
    readAsset(dir, "background.png"),
    readAsset(dir, "background@2x.png"),
    readAsset(dir, "background@3x.png"),
  ]);
  return { icon, icon2x, icon3x, logo, logo2x, strip, strip2x, background, background2x, background3x };
}
