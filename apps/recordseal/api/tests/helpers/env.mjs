import worker from "../../src/index.js";
import { KeyStore } from "../../src/keys.js";
import { TrialRateLimiter } from "../../src/rate-limit.js";

/** Generated per test run; no private key material is committed to the tree. */
const TEST_KEY_PAIR = await crypto.subtle.generateKey({ name: "Ed25519" }, true, ["sign", "verify"]);
const TEST_PKCS8 = new Uint8Array(await crypto.subtle.exportKey("pkcs8", TEST_KEY_PAIR.privateKey));
const TEST_PUBLIC_RAW = await crypto.subtle.exportKey("jwk", TEST_KEY_PAIR.publicKey);

export const TEST_PRIVATE_KEY = TEST_KEY_PAIR.privateKey;
export const TEST_PUBLIC_KEY = TEST_KEY_PAIR.publicKey;
export const TEST_SIGNING_KEY_B64 = Buffer.from(TEST_PKCS8).toString("base64");
export const TEST_KID = "recordseal-test-v1";
export const TEST_PUBLIC_JWK = {
  kty: TEST_PUBLIC_RAW.kty,
  crv: TEST_PUBLIC_RAW.crv,
  x: TEST_PUBLIC_RAW.x,
  kid: TEST_KID,
  use: "sig",
  alg: "EdDSA",
};
export const TEST_JWKS = { keys: [TEST_PUBLIC_JWK] };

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

/** Stand-in for the RECORDSEAL_TRIAL_LIMITS Durable Object namespace (one per network). */
export class MemoryTrialLimitsNamespace {
  constructor() {
    this.objects = new Map();
  }
  idFromName(name) {
    return name;
  }
  get(id) {
    if (!this.objects.has(id)) {
      const storage = new MemoryDurableObjectStorage(new Map());
      this.objects.set(id, new TrialRateLimiter({ storage }, {}));
    }
    return this.objects.get(id);
  }
}

/** Simple in-memory Workers KV stand-in for the optional licence-row binding. */
export class MemoryKV {
  constructor() {
    this.map = new Map();
  }
  async get(key) {
    return this.map.get(key) ?? null;
  }
  async put(key, value) {
    this.map.set(key, value);
  }
}

export function makeEnv(overrides = {}) {
  return {
    RECORDSEAL_KEYS: new MemoryKeyNamespace(),
    RECORDSEAL_TRIAL_LIMITS: new MemoryTrialLimitsNamespace(),
    RECORDSEAL_RECEIPT_SIGNING_KEY_PKCS8: TEST_SIGNING_KEY_B64,
    RECORDSEAL_RECEIPT_KID: TEST_KID,
    ...overrides,
  };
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
