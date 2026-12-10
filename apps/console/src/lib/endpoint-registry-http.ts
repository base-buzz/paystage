import {
  ENDPOINT_BODY_MAX,
  problem,
  type ProblemDetails,
} from "./endpoint-registry";

/**
 * #960: read one bounded submission body.
 *
 * Kept out of the route file because Next.js treats a route module's exports as its contract; a helper exported
 * beside `POST` is a build-time type error, not a convenience. `application/x-www-form-urlencoded` is accepted as
 * well as JSON so a browser with no client JavaScript can still submit the form; both paths reach the same
 * validators in `endpoint-registry.ts`.
 */
type BodyResult = { ok: true; payload: unknown } | { ok: false; problem: ProblemDetails };

/**
 * Read one bounded body. `application/x-www-form-urlencoded` is accepted as well as JSON so a browser with no client
 * JavaScript can still submit the form; both paths go through the same validators.
 */
export async function readSubmissionBody(request: Request): Promise<BodyResult> {
  const declared = request.headers.get("content-length");
  if (declared !== null && Number(declared) > ENDPOINT_BODY_MAX) {
    return {
      ok: false,
      problem: problem({
        status: 413,
        code: "endpoint_submission_too_large",
        title: "The submission body is too large",
        detail: `content-length ${declared} exceeds the ${ENDPOINT_BODY_MAX}-byte cap.`,
        fix: "Send the four short fields only: url, name, price and chain.",
      }),
    };
  }

  let text: string;
  try {
    text = await request.text();
  } catch {
    return {
      ok: false,
      problem: problem({
        status: 400,
        code: "endpoint_submission_unreadable",
        title: "The request body could not be read",
        detail: "The body stream ended or was malformed before it could be read.",
        fix: "Retry once with a complete body.",
        retriable: true,
      }),
    };
  }

  if (text.length > ENDPOINT_BODY_MAX) {
    return {
      ok: false,
      problem: problem({
        status: 413,
        code: "endpoint_submission_too_large",
        title: "The submission body is too large",
        detail: `The body is ${text.length} bytes; the cap is ${ENDPOINT_BODY_MAX}.`,
        fix: "Send the four short fields only: url, name, price and chain.",
      }),
    };
  }

  const contentType = (request.headers.get("content-type") ?? "").toLowerCase();
  if (contentType.includes("application/x-www-form-urlencoded")) {
    return { ok: true, payload: Object.fromEntries(new URLSearchParams(text)) };
  }

  try {
    return { ok: true, payload: JSON.parse(text) as unknown };
  } catch {
    return {
      ok: false,
      problem: problem({
        status: 400,
        code: "invalid_json",
        title: "Request body is not valid JSON",
        detail: "The body could not be parsed as JSON, and it was not a form submission.",
        fix: "Send a JSON object with url, name, price and chain, or post the form without a JSON content type.",
      }),
    };
  }
}

