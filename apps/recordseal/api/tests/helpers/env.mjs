import worker from "../../src/index.js";
import { KeyStore } from "../../src/keys.js";

/** A test-only secret. It is not deployed anywhere and holds no authority. */
export const TEST_SECRET = "recordseal-unit-test-hmac-secret-0123456789-abcdef";

/**
 * Stand-in for a Durable Object's transactional storage. Values are kept as JSON
 * strings in a shared Map so tests can inspect and seed accounts directly; the
 * transaction queue serializes concurrent read-modify-writes the way a Durable
 * Object does.
 */
export class MemoryDurableObjectStorage {
  constructor(map) {
    this.map = map;
    this.tail = Promise.resolve();
  }
  async get(key) {
    const raw = this.map.get(key);
    return raw === undefined ? undefined : JSON.parse(raw);
  }
  async put(key, value) {
    this.map.set(key, JSON.stringify(value));
  }
  transaction(callback) {
    const run = this.tail.then(() => callback(this));
    this.tail = run.then(() => undefined, () => undefined);
    return run;
  }
}

/** Stand-in for the RECORDSEAL_KEYS Durable Object namespace: one object per key. */
export class MemoryKeyNamespace {
  constructor() {
    this.map = new Map();
    this.objects = new Map();
  }
  idFromName(name) {
    return name;
  }
  get(id) {
    if (!this.objects.has(id)) {
      const storage = new MemoryDurableObjectStorage(this.map);
      this.objects.set(id, new KeyStore({ storage }, {}));
    }
    return this.objects.get(id);
  }
}

export function makeEnv(overrides = {}) {
  return { RECORDSEAL_KEYS: new MemoryKeyNamespace(), RECORDSEAL_RECEIPT_SECRET: TEST_SECRET, ...overrides };
}

export async function call(env, path, { method = "GET", body, rawBody, headers = {} } = {}) {
  const finalHeaders = { ...headers };
  const init = { method, headers: finalHeaders };
  if (rawBody !== undefined) {
    init.body = rawBody;
    finalHeaders["content-type"] ??= "application/json";
  } else if (body !== undefined) {
    init.body = JSON.stringify(body);
    finalHeaders["content-type"] ??= "application/json";
  }
  return worker.fetch(new Request(`https://api.recordseal.app${path}`, init), env);
}

export async function json(response) {
  return response.json();
}

/** Issue a trial key through the public endpoint. */
export async function trial(env, body = {}) {
  const response = await call(env, "/v1/keys/trial", { method: "POST", body });
  return { response, json: await response.json() };
}

/** Read a stored account record straight from the Durable Object stand-in. */
export async function storedAccount(env, key) {
  const hash = await hashKeyForTest(key);
  const stub = env.RECORDSEAL_KEYS.get(env.RECORDSEAL_KEYS.idFromName(hash));
  return stub.get(hash);
}

export async function hashKeyForTest(key) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(key));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}
