/**
 * The 451 a suspended hosted endpoint answers, in one place (#1243, #1260).
 *
 * The endpoint route, its per-endpoint discovery document and its MCP card all refuse the same way: a crawler or
 * caller cannot get a card or a challenge from a slug the takedown register has suspended.
 */
import { NextResponse } from "next/server";

import { channelLabel, publicSuspension, type TakedownRecord } from "./takedown";

const NO_STORE = { "cache-control": "no-store" } as const;

export function suspendedEndpointResponse(row: TakedownRecord): Response {
  const notice = publicSuspension(row);
  return NextResponse.json(
    {
      ok: false,
      error: "endpoint_suspended",
      slug: notice.endpointSlug,
      notice_id: notice.recordId,
      suspended_at: notice.actedAt,
      requested_by: notice.requestedBy,
      request_channel: notice.requestChannel,
      request_channel_label: channelLabel(notice.requestChannel),
      received_at: notice.receivedAt,
      deadline_at: notice.deadlineAt,
      reason: notice.reason,
      removed: notice.removed,
      seller_notice: notice.sellerNotice,
      seller_notified_at: notice.sellerNotifiedAt,
      seller_notified_via: notice.sellerNotifiedVia,
      detail: `this endpoint is suspended (record ${notice.recordId}); the rest of the service is unaffected`,
    },
    {
      status: 451,
      headers: {
        ...NO_STORE,
        "x-robots-tag": "noindex, nofollow",
        "x-takedown-id": notice.recordId,
      },
    },
  );
}

export function takedownStateUnavailableResponse(): Response {
  return NextResponse.json(
    {
      ok: false,
      error: "takedown_state_unavailable",
      detail: "the takedown register could not be read, so this endpoint cannot answer until its status is known",
    },
    { status: 503, headers: NO_STORE },
  );
}
