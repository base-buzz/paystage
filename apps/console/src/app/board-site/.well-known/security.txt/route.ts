export const dynamic = "force-static";

/**
 * `/.well-known/security.txt` for 402board (RFC 9116).
 *
 * A property that publishes measurements of other people's endpoints needs a way to report a problem with the
 * measurement itself, not only with the PayStage API. The contact is the project security mailbox; `Expires` keeps an
 * abandoned file detectable.
 */
export function GET() {
  const expires = new Date(Date.now() + 365 * 24 * 60 * 60 * 1000).toISOString();
  const body = `# Security policy for 402board
Contact: mailto:security@paystage.xyz
Expires: ${expires}
Preferred-Languages: en
Canonical: https://402board.com/.well-known/security.txt
Policy: https://github.com/base-buzz/paystage/blob/main/SECURITY.md
`;
  return new Response(body, {
    headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "public, max-age=300" },
  });
}
