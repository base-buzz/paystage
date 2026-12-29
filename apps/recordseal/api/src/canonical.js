/**
 * Canonical JSON for RecordSeal receipts.
 *
 * The receipt is signed over the canonical JSON of the receipt payload without its
 * `signature` field, and `answer_sha256` is the SHA-256 of the canonical JSON of the
 * answer object. Both sides (Worker and MCP verifier) must produce identical bytes for
 * identical values, so the rule is written down once here and nowhere else:
 *
 *   - object keys sorted by code unit (Array.prototype.sort on the key strings)
 *   - no whitespace
 *   - strings JSON-escaped (JSON.stringify)
 *   - numbers in JSON.stringify form; non-finite numbers are refused
 *   - arrays in order; null, true, false as JSON literals
 *
 * This is the same canonicalisation the PayStage receipt uses: the verifier re-serialises
 * the parsed payload, so key order in the transmitted JSON does not matter.
 */

export function canonicalize(value) {
  if (value === null) return "null";
  const type = typeof value;
  if (type === "string" || type === "boolean") return JSON.stringify(value);
  if (type === "number") {
    if (!Number.isFinite(value)) throw new Error("canonicalize: non-finite number");
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => canonicalize(item)).join(",")}]`;
  }
  if (type === "object") {
    const keys = Object.keys(value).sort();
    const parts = [];
    for (const key of keys) {
      const item = value[key];
      if (item === undefined) continue;
      parts.push(`${JSON.stringify(key)}:${canonicalize(item)}`);
    }
    return `{${parts.join(",")}}`;
  }
  throw new Error(`canonicalize: unsupported value of type ${type}`);
}

/** UTF-8 bytes of the canonical JSON. */
export function canonicalBytes(value) {
  return new TextEncoder().encode(canonicalize(value));
}

function hex(bytes) {
  let out = "";
  for (let i = 0; i < bytes.length; i += 1) out += bytes[i].toString(16).padStart(2, "0");
  return out;
}

export async function sha256Hex(input) {
  const bytes = typeof input === "string" ? new TextEncoder().encode(input) : input;
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return hex(new Uint8Array(digest));
}

/** SHA-256 of the canonical JSON of `value`, hex. */
export async function canonicalSha256(value) {
  return sha256Hex(canonicalBytes(value));
}
