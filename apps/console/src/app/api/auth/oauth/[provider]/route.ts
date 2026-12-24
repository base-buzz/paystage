import { handleConsoleOAuthStart } from "@/lib/oauth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** `GET /api/auth/oauth/<google|apple|github>` (#1806) — start a social sign-in beside SIWE. */
export async function GET(
  request: Request,
  context: { params: Promise<{ provider: string }> },
): Promise<Response> {
  const { provider } = await context.params;
  return handleConsoleOAuthStart(provider, request);
}
