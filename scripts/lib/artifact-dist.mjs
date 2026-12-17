/**
 * Compare a published tarball's `dist/` tree with a fresh local build, like-for-like.
 *
 * Extracted from `scripts/assert-artifact.mjs` so the comparison can be tested offline (#986). The old comparison walked only the
 * paths the tarball shipped and asked whether the local build had a different hash for the same path. That is blind in two
 * directions that matter:
 *
 *   - a **new** module built into `dist/` but absent from the tarball was never looked at, so a published package that predates a
 *     feature could pass while the repo had clearly moved on;
 *   - a module **deleted** in the repo but still served by npm was never looked at either.
 *
 * #986 arrived as "the published 0.5.1 dist differs from main"; the content differences were real, but the guard that reported
 * them could not see the additive half of the same class of drift. This module compares the *set* of shipped paths as well as their
 * hashes, after applying the package's own `files` filter (which is what npm applies when it builds the tarball).
 *
 * The `files` semantics implemented here are the ones this repo uses: an entry is an include, a `!` entry is an exclude, and a plain
 * entry that names a directory includes everything below it. npm's ordering subtleties (a later include re-including an excluded
 * path) are not implemented; no package in this repo relies on them, and a comparison that silently approximates is worse than one
 * that documents its scope.
 */

const globCache = new Map();

function escapeRegexChar(char) {
  return /[.*+?^${}()|[\]\\]/.test(char) ? `\\${char}` : char;
}

/** Translate the small glob subset npm's `files` uses (`*`, `**`, `?`) into an anchored RegExp. */
export function globToRegExp(pattern) {
  const cached = globCache.get(pattern);
  if (cached) return cached;

  let source = "";
  for (let i = 0; i < pattern.length; i += 1) {
    const char = pattern[i];
    if (char === "*") {
      if (pattern[i + 1] === "*") {
        // `**/` spans directories; a trailing `**` spans the rest of the path.
        if (pattern[i + 2] === "/") {
          source += "(?:[^/]+/)*";
          i += 2;
        } else {
          source += ".*";
          i += 1;
        }
      } else {
        source += "[^/]*";
      }
    } else if (char === "?") {
      source += "[^/]";
    } else {
      source += escapeRegexChar(char);
    }
  }

  const regex = new RegExp(`^${source}$`);
  globCache.set(pattern, regex);
  return regex;
}

/**
 * Does one `files` entry cover this path?
 *
 * A wildcard entry matches the path directly. A plain entry that names a directory (e.g. `"dist"`) covers the path inside it,
 * which is how npm treats `files: ["dist"]`.
 */
export function fileEntryMatches(path, entry) {
  if (!entry.includes("*") && !entry.includes("?")) {
    return path === entry || path.startsWith(`${entry}/`);
  }
  return globToRegExp(entry).test(path);
}

/**
 * The `dist/` paths a package would actually publish, given its `files` entries.
 *
 * When the manifest has no include rules at all, the whole local tree is expected — there is nothing to filter by.
 */
export function shippedDistPaths(paths, files = []) {
  const includes = files.filter((entry) => !String(entry).startsWith("!"));
  const excludes = files.filter((entry) => String(entry).startsWith("!")).map((entry) => String(entry).slice(1));

  if (includes.length === 0) return [...paths];
  return paths.filter(
    (path) => includes.some((entry) => fileEntryMatches(path, entry)) && !excludes.some((entry) => fileEntryMatches(path, entry)),
  );
}

/**
 * Compare the tarball's dist map with the local build's dist map.
 *
 * @param {object} input
 * @param {Map<string,string>} input.shippedDist  path → sha256, read from the published tarball
 * @param {Map<string,string>} input.localDist    path → sha256, read from the fresh local build
 * @param {string[]} [input.files]                the package.json `files` entries
 * @returns {{missing: string[], extra: string[], differing: string[], compared: number}}
 *   `missing`  built locally but absent from the tarball ("only in this build")
 *   `extra`    in the tarball but no longer produced or shipped ("only on npm")
 *   `differing` same path on both sides, different bytes
 *   `compared` paths compared, i.e. the expected shipped set minus `missing`
 */
export function compareDistTrees({ shippedDist, localDist, files = [] }) {
  const expected = shippedDistPaths([...localDist.keys()], files);
  const expectedSet = new Set(expected);
  const shippedPaths = [...shippedDist.keys()];

  const missing = expected.filter((path) => !shippedDist.has(path));
  const extra = shippedPaths.filter((path) => !expectedSet.has(path));
  const differing = shippedPaths.filter(
    (path) => expectedSet.has(path) && localDist.has(path) && shippedDist.get(path) !== localDist.get(path),
  );

  return { missing, extra, differing, compared: expected.length - missing.length };
}
