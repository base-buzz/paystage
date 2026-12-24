import { apiCatalogHeadResponse, apiCatalogResponse } from "@/lib/api-catalog";

/**
 * `/.well-known/api-catalog` on 402board.com — RFC 9727 (#1268).
 *
 * Reached through the host-scoped `boardRewrite` in `next.config.ts`, not by the root route.
 */
export const dynamic = "force-static";

export function GET() {
  return apiCatalogResponse("board");
}

export function HEAD() {
  return apiCatalogHeadResponse("board");
}
