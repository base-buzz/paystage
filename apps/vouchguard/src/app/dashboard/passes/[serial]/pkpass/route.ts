import { handlePkpassRequest } from "@/lib/pkpass-route";

/**
 * The `.pkpass` download (#1036).
 *
 * `force-dynamic` because the answer depends on the session cookie and on the stored row; a cached card
 * would be one account's pass served to another.
 */
export const dynamic = "force-dynamic";

export async function GET(request: Request, { params }: { params: Promise<{ serial: string }> }) {
  const { serial } = await params;
  return handlePkpassRequest(serial, undefined, request);
}
