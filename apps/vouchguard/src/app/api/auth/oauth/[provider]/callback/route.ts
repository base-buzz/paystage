import { handleOAuthCallback } from "../../../../../../lib/oauth-handlers";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** `GET|POST /api/auth/oauth/<google|apple|github>/callback` (#1806). */
export async function GET(
  request: Request,
  context: { params: Promise<{ provider: string }> },
): Promise<Response> {
  const { provider } = await context.params;
  return handleOAuthCallback(provider, request);
}

export async function POST(
  request: Request,
  context: { params: Promise<{ provider: string }> },
): Promise<Response> {
  const { provider } = await context.params;
  return handleOAuthCallback(provider, request);
}
