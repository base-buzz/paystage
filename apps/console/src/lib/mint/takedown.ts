/**
 * The takedown record, BEFORE the complaint (#1243).
 *
 * A complaint about one wrapped endpoint is answered by entering one row in `public.mint_takedowns` — the table and
 * this shape exist before the first complaint arrives, so the response is an entry, not a scramble. The record says
 * who asked, when, what we removed and why, who acted, and what the seller was told. It is not a moderation queue or
 * a pre-listing review: an entry is reactive and specific to one endpoint slug.
 *
 * The removable artefact is ours: the hosted 402 endpoint, its listing entry and its receipt challenge. The seller's
 * source URL and data are never touched by a takedown.
 */

export const TAKEDOWN_CHANNELS = ["host", "payment_processor", "registrar", "complainant", "other"] as const;
export type TakedownChannel = (typeof TAKEDOWN_CHANNELS)[number];

export const TAKEDOWN_ACTIONS = ["suspended", "declined"] as const;
export type TakedownAction = (typeof TAKEDOWN_ACTIONS)[number];

export const SELLER_NOTICE_CHANNELS = ["receipt_page", "email", "other"] as const;
export type SellerNoticeChannel = (typeof SELLER_NOTICE_CHANNELS)[number];

export const SLUG_RE = /^[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?$/;
export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The persisted row, exactly as PostgREST returns it. */
export interface TakedownRecord {
  id: string;
  endpoint_slug: string;
  requested_by: string;
  requester_contact: string | null;
  request_channel: TakedownChannel;
  received_at: string;
  demand: string;
  deadline_at: string | null;
  action: TakedownAction;
  reason: string;
  removed: string;
  acting_operator: string;
  acted_at: string;
  seller_notice: string | null;
  seller_notified_at: string | null;
  seller_notified_via: SellerNoticeChannel | null;
  restored_at: string | null;
  restored_by: string | null;
  restore_reason: string | null;
  notes: string | null;
}

/** What an operator supplies to enter a complaint/action. */
export interface TakedownRequest {
  endpointSlug: string;
  requestedBy: string;
  requesterContact: string | null;
  requestChannel: TakedownChannel;
  receivedAt: string;
  demand: string;
  deadlineAt: string | null;
  action: TakedownAction;
  reason: string;
  removed: string;
  sellerNotice: string | null;
  sellerNotifiedVia: SellerNoticeChannel | null;
  notes: string | null;
}

/** The notice projected to the seller / public endpoint — never requester_contact or operator notes. */
export interface PublicSuspension {
  recordId: string;
  endpointSlug: string;
  requestedBy: string;
  requestChannel: TakedownChannel;
  receivedAt: string;
  actedAt: string;
  deadlineAt: string | null;
  reason: string;
  removed: string;
  sellerNotice: string | null;
  sellerNotifiedAt: string | null;
  sellerNotifiedVia: SellerNoticeChannel | null;
}

const CHANNEL_LABEL: Record<TakedownChannel, string> = {
  host: "host",
  payment_processor: "payment processor / facilitator",
  registrar: "registrar",
  complainant: "complainant",
  other: "other",
};

function text(value: unknown): string | null {
  return typeof value === "string" ? value.trim() : null;
}

function isoDate(value: unknown): string | null {
  if (typeof value !== "string" || value.trim() === "") return null;
  const ms = Date.parse(value.trim());
  if (!Number.isFinite(ms)) return null;
  return new Date(ms).toISOString();
}

function optionalText(value: unknown, max: number): string | null | undefined {
  if (value === undefined || value === null) return null;
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  if (trimmed === "") return null;
  if (trimmed.length > max) return undefined;
  return trimmed;
}

function requiredText(value: unknown, max: number): string | null {
  const t = text(value);
  if (!t || t.length > max) return null;
  return t;
}

export type ParseTakedown =
  | { ok: true; request: TakedownRequest }
  | { ok: false; errors: string[] };

/**
 * Validate one action request. Every field the done-when names is required, because a record with a blank "why" or
 * "what was removed" is not a record; optional fields become null rather than empty strings.
 */
export function parseTakedownRequest(body: unknown): ParseTakedown {
  const value = (body ?? {}) as Record<string, unknown>;
  const errors: string[] = [];

  const endpointSlug = text(value.endpointSlug ?? value.endpoint_slug)?.toLowerCase() ?? "";
  if (!SLUG_RE.test(endpointSlug)) errors.push("endpointSlug must be a hosted-endpoint slug (lowercase letters, digits, hyphens)");

  const requestedBy = requiredText(value.requestedBy ?? value.requested_by, 240);
  if (!requestedBy) errors.push("requestedBy is required (who asked; up to 240 characters)");

  const rawChannel = text(value.requestChannel ?? value.request_channel);
  const requestChannel = TAKEDOWN_CHANNELS.find((c) => c === rawChannel);
  if (!requestChannel) errors.push(`requestChannel must be one of: ${TAKEDOWN_CHANNELS.join(", ")}`);

  const receivedAt = isoDate(value.receivedAt ?? value.received_at);
  if (!receivedAt) errors.push("receivedAt must be an ISO-8601 timestamp (when the complaint arrived)");

  const demand = requiredText(value.demand, 4000);
  if (!demand) errors.push("demand is required (what the complainant/intermediary asked for; up to 4000 characters)");

  let deadlineAt: string | null = null;
  if (value.deadlineAt !== undefined && value.deadlineAt !== null && value.deadlineAt !== "") {
    deadlineAt = isoDate(value.deadlineAt);
    if (!deadlineAt) errors.push("deadlineAt must be an ISO-8601 timestamp when supplied");
  } else if (value.deadline_at !== undefined && value.deadline_at !== null && value.deadline_at !== "") {
    deadlineAt = isoDate(value.deadline_at);
    if (!deadlineAt) errors.push("deadlineAt must be an ISO-8601 timestamp when supplied");
  }

  const rawAction = text(value.action);
  const action = TAKEDOWN_ACTIONS.find((a) => a === rawAction);
  if (!action) errors.push(`action must be one of: ${TAKEDOWN_ACTIONS.join(", ")}`);

  const reason = requiredText(value.reason, 4000);
  if (!reason) errors.push("reason is required (why this endpoint was suspended or the complaint declined; up to 4000 characters)");

  const removed = requiredText(value.removed, 1000);
  if (!removed) errors.push("removed is required (what was removed from service; up to 1000 characters)");

  const sellerNoticeOptional = optionalText(value.sellerNotice ?? value.seller_notice, 4000);
  if (sellerNoticeOptional === undefined) errors.push("sellerNotice must be text up to 4000 characters");

  const rawVia = value.sellerNotifiedVia ?? value.seller_notified_via;
  let sellerNotifiedVia: SellerNoticeChannel | null = null;
  if (action === "suspended") {
    if (rawVia === undefined || rawVia === null || rawVia === "") {
      sellerNotifiedVia = "receipt_page";
    } else {
      const raw = text(rawVia);
      const matched = SELLER_NOTICE_CHANNELS.find((c) => c === raw);
      if (!matched) errors.push(`sellerNotifiedVia must be one of: ${SELLER_NOTICE_CHANNELS.join(", ")}`);
      else sellerNotifiedVia = matched;
    }
    if (!sellerNoticeOptional) errors.push("sellerNotice is required for a suspension (what the seller is told)");
  } else if (rawVia !== undefined && rawVia !== null && rawVia !== "") {
    errors.push("sellerNotifiedVia is only valid for a suspended action");
  }

  const requesterContactOptional = optionalText(value.requesterContact ?? value.requester_contact, 320);
  if (requesterContactOptional === undefined) errors.push("requesterContact must be text up to 320 characters");

  const notes = optionalText(value.notes, 4000);
  if (notes === undefined) errors.push("notes must be text up to 4000 characters");

  if (errors.length > 0 || !requestedBy || !requestChannel || !receivedAt || !demand || !action || !reason || !removed) {
    return { ok: false, errors };
  }

  return {
    ok: true,
    request: {
      endpointSlug,
      requestedBy,
      requesterContact: requesterContactOptional ?? null,
      requestChannel,
      receivedAt,
      demand,
      deadlineAt,
      action,
      reason,
      removed,
      sellerNotice: action === "suspended" ? sellerNoticeOptional ?? null : null,
      sellerNotifiedVia: action === "suspended" ? sellerNotifiedVia : null,
      notes: notes ?? null,
    },
  };
}

export function isActiveTakedown(row: Pick<TakedownRecord, "action" | "restored_at">): boolean {
  return row.action === "suspended" && !row.restored_at;
}

/** What the seller and a caller of the suspended endpoint are told. Omits requester_contact and operator notes. */
export function publicSuspension(row: TakedownRecord): PublicSuspension {
  return {
    recordId: row.id,
    endpointSlug: row.endpoint_slug,
    requestedBy: row.requested_by,
    requestChannel: row.request_channel,
    receivedAt: row.received_at,
    actedAt: row.acted_at,
    deadlineAt: row.deadline_at,
    reason: row.reason,
    removed: row.removed,
    sellerNotice: row.seller_notice,
    sellerNotifiedAt: row.seller_notified_at,
    sellerNotifiedVia: row.seller_notified_via,
  };
}

export function channelLabel(channel: TakedownChannel): string {
  return CHANNEL_LABEL[channel] ?? channel;
}

/** One sentence the receipt page and the notice endpoint print for the seller. */
export function composeSuspensionNotice(row: Pick<TakedownRecord,
  "id" | "endpoint_slug" | "requested_by" | "request_channel" | "received_at" | "acted_at" |
  "reason" | "removed" | "seller_notice">): string {
  const notice = row.seller_notice ? ` Seller notice: ${row.seller_notice}` : "";
  return `This endpoint is suspended. Removed: ${row.removed}. Reason: ${row.reason}. Requested by ${row.requested_by} (${channelLabel(row.request_channel)}) on ${row.received_at}; actioned at ${row.acted_at}.${notice} Takedown record ${row.id}.`;
}

/** The default text for `removed` when a complaint is declined and nothing is taken down. */
export const DECLINED_REMOVED = "none — complaint declined; no endpoint or listing removed";

/** Parse the JSON body a suspended endpoint serves (a 451). Returns null when the shape is not a suspension. */
export function suspensionFromResponseBody(body: unknown, checkedAt: string): (PublicSuspension & { detail: string }) | null {
  if (!body || typeof body !== "object") return null;
  const value = body as Record<string, unknown>;
  if (value.error !== "endpoint_suspended") return null;
  const recordId = text(value.notice_id) ?? text(value.recordId);
  const endpointSlug = text(value.slug);
  const requestedBy = text(value.requested_by);
  const requestChannel = TAKEDOWN_CHANNELS.find((c) => c === text(value.request_channel));
  const receivedAt = isoDate(value.received_at);
  const actedAt = isoDate(value.acted_at ?? value.suspended_at) ?? checkedAt;
  const reason = text(value.reason);
  const removed = text(value.removed);
  const sellerNotice = text(value.seller_notice);
  if (!recordId || !endpointSlug || !requestedBy || !requestChannel || !receivedAt || !reason || !removed) return null;
  const suspension: PublicSuspension = {
    recordId,
    endpointSlug,
    requestedBy,
    requestChannel,
    receivedAt,
    actedAt,
    deadlineAt: isoDate(value.deadline_at),
    reason,
    removed,
    sellerNotice,
    sellerNotifiedAt: isoDate(value.seller_notified_at),
    sellerNotifiedVia: SELLER_NOTICE_CHANNELS.find((c) => c === text(value.seller_notified_via)) ?? null,
  };
  const detail = composeSuspensionNotice({
    id: recordId,
    endpoint_slug: endpointSlug,
    requested_by: requestedBy,
    request_channel: requestChannel,
    received_at: receivedAt,
    acted_at: actedAt,
    reason,
    removed,
    seller_notice: sellerNotice,
  });
  return { ...suspension, detail };
}
