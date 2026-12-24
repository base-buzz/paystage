/**
 * The Apple pass images. They are the rendered Vouch assets, copied into the package so the generator
 * works when installed outside the monorepo. `tests/pass.test.ts` compares them byte-for-byte with
 * `apps/console/public/pass/` — a copy that drifts from the renderer is the failure this guards.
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
  strip: Buffer;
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
  /** A directory containing icon.png, icon@2x.png, icon@3x.png, logo.png and strip.png. */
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
  const [icon, icon2x, icon3x, logo, strip] = await Promise.all([
    readAsset(dir, "icon.png"),
    readAsset(dir, "icon@2x.png"),
    readAsset(dir, "icon@3x.png"),
    readAsset(dir, "logo.png"),
    readAsset(dir, "strip.png"),
  ]);
  return { icon, icon2x, icon3x, logo, strip };
}
