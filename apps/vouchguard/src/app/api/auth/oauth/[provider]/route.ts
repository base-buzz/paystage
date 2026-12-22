import { handleOAuthStart } from "../../../../../lib/oauth-handlers";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** `GET /api/auth/oauth/<google|apple|github>` (#1806). */
export async function GET(
  request: Request,
  context: { params: Promise<{ provider: string }> },
): Promise<Response> {
  const { provider } = await context.params;
  return handleOAuthStart(provider, request);
}
