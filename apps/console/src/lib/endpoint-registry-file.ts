/**
 * #960: the dev-only reviewed queue.
 *
 * There is no endpoint-registry table in this codebase and no writable store wired for it, so this module is
 * deliberately small: append a `pending` row to a committed JSON file that a human reviews and merges into
 * `endpoint-registry.approved.json`. It is imported only by the POST route in non-production; production answers
 * `501 endpoint_registry_not_configured` before this file is touched, because a Cloudflare Worker has no durable
 * filesystem and a queue that vanishes is worse than a route that says it is not configured.
 *
 * The file is rewritten via a temp file and a rename so a crash mid-write cannot leave half a JSON document. Writes
 * are serialised through one promise chain, because two submissions in the same second would otherwise read the same
 * "before" array and one would be lost.
 */
import { existsSync } from "node:fs";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";

import type { RegistryEntry, RegistryStore } from "./endpoint-registry";

const PENDING_FILE = "endpoint-registry.pending.json";
const APPROVED_FILE = "endpoint-registry.approved.json";

interface RegistryFile {
  note?: string;
  entries: unknown;
}

/**
 * Resolve `apps/console/data` from the working directory when it is the app root, and from the repository root when
 * a check or a test invokes it from there. Both are real invocations in this repo; guessing one breaks the other.
 */
function dataDir(): string {
  const cwd = process.cwd();
  if (existsSync(join(cwd, "data", PENDING_FILE))) return join(cwd, "data");
  if (existsSync(join(cwd, "apps", "console", "data", PENDING_FILE))) return join(cwd, "apps", "console", "data");
  return join(cwd, "data");
}

function asEntries(raw: unknown): RegistryEntry[] {
  return Array.isArray(raw) ? (raw as RegistryEntry[]) : [];
}

async function readDocument(path: string): Promise<RegistryFile> {
  try {
    return JSON.parse(await readFile(path, "utf8")) as RegistryFile;
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === "ENOENT") return { entries: [] };
    throw error;
  }
}

/** Preserve the file's `note`: it is the instruction a human reads before merging. */
async function writeDocument(path: string, document: RegistryFile & { entries: RegistryEntry[] }): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  const temporary = `${path}.${process.pid}.${Date.now()}.tmp`;
  await writeFile(temporary, `${JSON.stringify(document, null, 2)}\n`, "utf8");
  await rename(temporary, path);
}

/**
 * A queue store over the two committed files. `list()` reads both halves, because a duplicate is a duplicate whether
 * it is waiting for review or already public.
 */
export function createFileRegistryStore(): RegistryStore {
  const dir = dataDir();
  const pendingPath = join(dir, PENDING_FILE);
  const approvedPath = join(dir, APPROVED_FILE);
  let writes: Promise<void> = Promise.resolve();

  return {
    async list() {
      const [pending, approved] = await Promise.all([readDocument(pendingPath), readDocument(approvedPath)]);
      return [...asEntries(pending.entries), ...asEntries(approved.entries)];
    },
    async append(entry) {
      const run = writes.then(async () => {
        const document = await readDocument(pendingPath);
        const entries = asEntries(document.entries);
        entries.push(entry);
        await writeDocument(pendingPath, { ...document, entries });
      });
      writes = run.catch(() => undefined);
      await run;
    },
  };
}
