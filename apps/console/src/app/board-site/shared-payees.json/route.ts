import { SHARED_PAYEE_SPLIT } from "@/lib/shared-payee-split";

export const dynamic = "force-static";

/** The committed #1831 shared-payee split — every shared provider with its payee set and measured Base inflow. */
export function GET() {
  return new Response(JSON.stringify(SHARED_PAYEE_SPLIT), {
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "public, max-age=300",
    },
  });
}
