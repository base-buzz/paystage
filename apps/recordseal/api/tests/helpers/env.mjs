import worker from "../../src/index.js";

/** A test-only secret. It is not deployed anywhere and holds no authority. */
export const TEST_SECRET = "recordseal-unit-test-hmac-secret-0123456789-abcdef";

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
  return { RECORDSEAL_KEYS: new MemoryKV(), RECORDSEAL_RECEIPT_SECRET: TEST_SECRET, ...overrides };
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

/** Read a stored account record straight from the KV stand-in. */
export async function storedAccount(env, key) {
  const raw = await env.RECORDSEAL_KEYS.get(`key:${await hashKeyForTest(key)}`);
  return raw ? JSON.parse(raw) : null;
}

export async function hashKeyForTest(key) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(key));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}
