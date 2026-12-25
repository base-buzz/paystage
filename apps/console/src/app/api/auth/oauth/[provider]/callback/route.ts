import { handleConsoleOAuthCallback } from "@/lib/oauth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** `GET|POST /api/auth/oauth/<google|apple|github>/callback` (#1806). */
export async function GET(
  request: Request,
  context: { params: Promise<{ provider: string }> },
): Promise<Response> {
  const { provider } = await context.params;
  return handleConsoleOAuthCallback(provider, request);
}

export async function POST(
  request: Request,
  context: { params: Promise<{ provider: string }> },
): Promise<Response> {
  const { provider } = await context.params;
  return handleConsoleOAuthCallback(provider, request);
}
