import payload from "../../public/hosted/static-payload.json";

/**
 * The committed static payload a hosted endpoint can answer with.
 *
 * `json` is the one handler whose contract is already "a fixed JSON document", so its answer can be a committed asset
 * rather than something assembled per request. The file is `public/hosted/static-payload.json`; this module imports it
 * at build time (Next inlines JSON for a Worker), which means the route serves exactly the bytes a reviewer can read in
 * the repository, and a static host can serve the same file at `HOSTED_STATIC_PAYLOAD_PATH`.
 *
 * This is deliberately narrow. `echo`, `sha256` and `fetch:` answers depend on the request or a third party, so they
 * still run in the route. A handler that returns nothing request-dependent is the only one where a static asset is the
 * same answer the handler would produce.
 *
 * The asset holds no caller data: it is not the paid answer's value that makes it safe, it is that the document is
 * fixed and public. A handler whose answer were valuable would need a private artefact, not this path.
 */
export const HOSTED_STATIC_PAYLOAD_PATH = "/hosted/static-payload.json";

/** The handlers whose answer is a committed asset. */
export const HOSTED_STATIC_HANDLERS = new Set(["json"]);

export function staticPayloadFor(handler: string): Record<string, unknown> | null {
  if (!HOSTED_STATIC_HANDLERS.has(handler)) return null;
  return payload as Record<string, unknown>;
}
