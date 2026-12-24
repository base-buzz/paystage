/**
 * Delivery of a minted pass (#1069): one HTTP call to the mail relay in the ops tree.
 *
 * The Worker cannot speak SMTP — Cloudflare has no outbound sockets in the shapes `bin/mail-send.mjs`
 * uses — and the mailbox credentials live in the ops volume, not in a Wrangler secret. The seam is
 * therefore a small internal relay (`/work/ops/bin/pass-mail-relay.mjs`) that accepts the same
 * envelope this module sends and hands it to the existing SMTP sender with an attachment path.
 *
 * **Fail closed.** With `PASS_MAIL_URL` or `PASS_MAIL_TOKEN` unset there is no mailer, and the mint
 * route refuses before it signs or stores anything: a pass that cannot be delivered is not minted.
 * The relay's failure is a 502 and the route deletes the artifact, so "sent" is never reported for a
 * pass nobody received.
 */

export interface PassMailAttachment {
  filename: string;
  contentType: string;
  /** Base64 of the exact `.pkpass` bytes. */
  contentBase64: string;
}

export interface PassMail {
  to: string;
  subject: string;
  text: string;
  attachments: PassMailAttachment[];
}

export interface PassMailer {
  send(mail: PassMail): Promise<void>;
}

export interface PassMailerEnv {
  PASS_MAIL_URL?: string;
  PASS_MAIL_TOKEN?: string;
}

function nonEmpty(value: string | undefined | null): value is string {
  return typeof value === "string" && value.length > 0;
}

export function createHttpPassMailer(env: PassMailerEnv): PassMailer | undefined {
  if (!nonEmpty(env.PASS_MAIL_URL) || !nonEmpty(env.PASS_MAIL_TOKEN)) return undefined;
  const url = env.PASS_MAIL_URL.trim();
  const token = env.PASS_MAIL_TOKEN;

  return {
    async send(mail: PassMail): Promise<void> {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 20_000);
      try {
        const response = await fetch(url, {
          method: "POST",
          headers: {
            Authorization: `Bearer ${token}`,
            "Content-Type": "application/json",
            Accept: "application/json",
          },
          // The relay's wire shape is snake_case, matching the JSON `mail-send.mjs --json` accepts;
          // the TypeScript shape stays camelCase. One translation, at the boundary.
          body: JSON.stringify({
            to: mail.to,
            subject: mail.subject,
            text: mail.text,
            attachments: mail.attachments.map((attachment) => ({
              filename: attachment.filename,
              content_type: attachment.contentType,
              content_base64: attachment.contentBase64,
            })),
          }),
          signal: controller.signal,
        });
        if (!response.ok) {
          // The body may name the relay's own failure; it never contains the holder address.
          const detail = await response.text().catch(() => "");
          throw new Error(`pass mail relay answered HTTP ${response.status}${detail ? `: ${detail.slice(0, 160)}` : ""}`);
        }
      } finally {
        clearTimeout(timer);
      }
    },
  };
}
