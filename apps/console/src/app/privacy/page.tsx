import type { Metadata } from "next";
import "../landing.css";
import Link from "next/link";

/**
 * The privacy page.
 *
 * Written against `apps/hosted/src/telemetry.ts` rather than from memory: every field listed here is one the code
 * actually writes, and `scripts/check-privacy.mjs` fails when the two drift. A privacy policy that overstates what
 * we collect is merely dull; one that understates it is a lie with a footer link.
 */
export const metadata: Metadata = {
  title: "Privacy",
  description:
    "What PayStage records when an evaluation is made, what it does not record, and how to have a row removed.",
};

export default function PrivacyPage() {
  return (
    <main className="lp-wrap lp-prose">
      <h1>Privacy</h1>
      <p className="lp-lead">
        PayStage is a payment-safety tool used by agents. Nothing here requires an account: every tool, the free tier, the
        paid path and every receipt work signed out. There are no tracking cookies and no pixels. One first-party
        session cookie can remember the listing token (<code>?channel=</code>) you arrived from; it holds only that token
        and no identifier.

        Signing in is optional and exists for one reason — to remember your theme and language on another device. This
        page states exactly what a call records and exactly what an account would store.
      </p>

      <h2>What a call records</h2>
      <p>
        One row per call, in our own database. A batch-settled call also records <code>channel_id</code>,{" "}
        <code>settlement_kind</code> and <code>settlement_statement</code> — the channel the payment went through,
        whether it settled by cumulative voucher, and the human-readable statement shown with the response:
      </p>
      <ul>
        <li>
          <strong>when</strong> — a timestamp
        </li>
        <li>
          <strong>source</strong> — <code>dev-loadgen</code>, <code>our-probe</code>,{" "}
          <code>operator-agent</code> or <code>unknown-agent</code>, as the caller labels it. An
          unlabelled call is <code>unknown-agent</code>, not a claim about who the caller is; older
          rows keep their stored value and are mapped to these four on read
        </li>
        <li>
          <strong>tool</strong> — which of the tools was called
        </li>
        <li>
          <strong>client package</strong> and <strong>client version</strong> — the SDK build that made the call, taken
          from an <code>x-paystage-client</code> header or the user agent when it names one of our packages. This is the
          build, not you: no IP address, no user-agent string, and nothing that identifies a person is stored. It exists
          so a release can be checked against what is actually installed.
        </li>
        <li>
          <strong>channel</strong> — the listing token from <code>?channel=</code> (or the legacy <code>?from=</code>) on a listing URL, lowercased and limited
          to <code>[a-z0-9._-]</code> and 32 characters. Nothing else about the visit is read: no IP address, no
          referrer URL and no user-agent string. A missing or invalid token is stored as null (unknown), never as
          &quot;direct&quot;.
        </li>
        <li>
          <strong>demand host</strong> — when a paid intel402 call names a seller with <code>?host=</code>, that hostname is
          recorded so we can tell which sellers agents look for and do not find. It is the hostname the caller typed,
          which is public by definition (it is the site being asked about); no person, IP address or user-agent string is
          stored with it. Every other call records null.
        </li>
        <li>
          <strong>decision</strong> and <strong>reason codes</strong> — for example <code>do_not_pay</code> with{" "}
          <code>known drainer</code>
        </li>
        <li>
          <strong>network</strong> — the CAIP-2 id, e.g. <code>eip155:8453</code>
        </li>
        <li>
          <strong>mandate serial</strong> — <code>mandate_serial</code>, the serial of the mandate a call was judged
          under when the caller supplied one, recorded on the decision and on the settlement row so a payment can be
          joined to the mandate that authorised it. A call with no mandate records null, never a guess or an empty
          string (#1046).
        </li>
        <li>
          <strong>latency</strong> — how long the evaluation took, in milliseconds
        </li>
        <li>
          <strong>amount</strong> and <strong>payee</strong> — the payment being judged, when one was supplied
        </li>
        <li>
          <strong>transaction hash</strong> and <strong>payer address</strong> — only when a settlement happened,
          read from the payment receipt
        </li>
        <li>
          <strong>batch settlement fields</strong> — <code>channel_id</code> (the batch-settlement channel id, bytes32),
          <code>settlement_kind</code> (<code>voucher</code> for a batched call; absent on per-call payments) and{" "}
          <code>settlement_statement</code> (a human-readable settlement statement for batch rows). These describe the
          settlement on chain, not the person: no IP address or user-agent string is stored with them.
        </li>
        <li>
          <strong>caller provenance</strong> — one of <code>own-ci</code>, <code>own-loadgen</code>,{" "}
          <code>own-probe</code> or <code>unknown</code>. It says whether a caller proved it was our own test or probe
          traffic, by sending a header signed with our key; a caller that does not prove it is stored as{" "}
          <code>unknown</code>, which is not the same as external. It is never inferred from an IP address, a user agent
          or a referrer: the only way it becomes anything other than <code>unknown</code> is a signature, so it
          describes who can prove they caused a call, not who you are.
        </li>
        <li>
          <strong>request id</strong>, <strong>facilitator status</strong>, <strong>error class</strong> — for
          debugging a failure
        </li>
        <li>
          <strong>channel id</strong>, <strong>settlement kind</strong> and <strong>settlement statement</strong>{" "}
          (<code>channel_id</code>, <code>settlement_kind</code>, <code>settlement_statement</code>) — recorded for
          batch-settlement calls only: the bytes32 channel the payment went through, whether it settled by cumulative
          voucher or a per-call transaction, and the human-readable statement shown with the response
        </li>
      </ul>

      <h2>Private payment rail for minted endpoints (blind tokens)</h2>
      <p>
        A seller can mint a hosted endpoint on a private rail instead of the standard per-call x402 rail. One rail is
        built — <code>blind-pack</code>, an x402 prepaid pack of Privacy Pass tokens (RFC 9474 blind RSA, RFC 9576
        architecture, RFC 9577 <code>Authorization: PrivateToken</code>, RFC 9578 issuance). One x402 payment buys a
        pack of tokens; each protected call presents one and is verified locally, with no chain call and no facilitator
        call. A Cashu ecash rail is <strong>not built</strong> by this work.
      </p>
      <ul>
        <li>
          <strong>What is unlinked</strong> — the on-chain payment from the call. A token carries only the token type,
          a random nonce, the shared challenge digest, the issuer key id and the blind signature; it carries no payer
          address, pack id, receipt id or deposit reference. The x402 payment moves only the pack price from the buyer
          to <code>payTo</code>; no token material is sent on-chain.
        </li>
        <li>
          <strong>What the redemption log records</strong> — only the token&rsquo;s own SHA-256 (<code>tokenId</code>),
          the timestamp (<code>at</code>), the outcome and the reason. Never the payer, pack, transaction or request
          headers. A token-paid call is not written to the <code>events</code> paid-call log at all, because that row
          would carry a per-call payer and transaction with no settlement behind it. The redemption log is held in the
          isolate&rsquo;s memory and is not written to the database in this lane.
        </li>
        <li>
          <strong>Replay refusal is per isolate in this deployment</strong> — a token presented twice in the same
          isolate is refused with <code>401 token_already_redeemed</code> before the handler runs. A multi-instance
          deployment needs a shared replay store keyed by the token id, which is <strong>not built</strong> by this
          work; without it a replay that lands on a different isolate is not caught.
        </li>
        <li>
          <strong>What the seller still sees</strong> — the connection (including the IP address) and the timestamp,
          and the content of the call and the answer. The service provider is normally both the issuer and the
          verifier, so it observes each call as it arrives and can correlate calls from the same network or session.
          A seller that is also the verifier is <em>not</em> anonymous to the buyer.
        </li>
        <li>
          <strong>What it does not hide</strong> — unlinkability holds against the issuer&rsquo;s stored record and
          the chain only, and only when many buyers&rsquo; tokens mix. Tokens are bearer tokens: there is
          <strong>no refund for unspent tokens</strong>. Cashu-style ecash is not built, and neither rail claims
          anonymity from the seller or the issuer.
        </li>
        <li>
          <strong>Which rail gives what</strong> — the standard x402 rail records the payer address and per-call
          transaction; the blind-pack rail records one on-chain payment per pack and no per-call payer or transaction
          in the seller&rsquo;s own logs, while the seller still sees the connection and call content above.
        </li>
      </ul>

      <h2>Payer first-seen</h2>
      <p>
        One fact is kept about a payer so that a first payment can be treated differently from a returning one. It is
        two values, and nothing else:
      </p>
      <ul>
        <li>
          <strong>a salted key</strong> — an HMAC-SHA-256 of the payer identifier under a salt we hold. The address
          itself is not stored. Reading the table cannot recover an address; anyone who holds the salt and an address
          can test whether that payer is present, so the key is pseudonymous, not anonymous.
        </li>
        <li>
          <strong>a first-seen timestamp</strong> — the first time we saw that key.
        </li>
      </ul>
      <p>
        This is a payer-age signal, not a payer history. It records no address graph, no payee or merchant, no amount,
        no last-seen time, no payment count, and nothing beyond the first sighting. No merchant or payee is stored
        beside the key, so the row cannot link a payer across merchants, and there is no join table that could
        reconstruct an address graph. The signal says when we first saw a salted key; it does not say who the payer is,
        whether they are new to the world, or that an older payer is trustworthy.
      </p>
      <p>
        The key and timestamp let one rule run: a first payment from a payer first seen recently, above a configured
        amount, returns <code>review</code>. The measured age is not returned to the caller — the verdict carries the
        reason, not the number. When the store cannot answer, the rule is skipped rather than treating every payment as
        new.
      </p>

      <h2>What it does not record</h2>
      <ul>
        <li>
          <strong>No IP address, and the free-tier counter is approximate on purpose.</strong> The daily allowance is
          counted per IP <em>inside one Worker isolate</em>, in that isolate's memory, and is never written to the
          database. A shared counter would have to live somewhere, and every option turned an address into a stored
          record; so the allowance is deliberately per isolate and therefore approximate at the edges — a caller who
          spreads across isolates may get a little more than the allowance, which we accept rather than keep a log
          that identifies people.
        </li>
        <li>
          <strong>No email address, name or password.</strong> Account creation is optional and uses a wallet signature,
          so there is nothing to leak and nothing to reset.
        </li>
        <li>
          <strong>No cookies that identify you.</strong> The only cookie is the session one described above: it stores a
          listing token, not an identifier, and it expires when the browser session does. No device identifier is
          written to the database.
        </li>
        <li>
          <strong>No referrer URL.</strong> The page that sent you is never read or logged. A publisher can attribute a
          visit only by putting <code>?channel=&lt;channel&gt;</code> on a URL that points at PayStage.
        </li>
        <li>
          <strong>No request bodies.</strong> We record the payment being judged, never the content of your request
          to the seller.
        </li>
        <li>
          <strong>No private keys.</strong> PayStage never holds one and cannot sign.
        </li>
      </ul>

      <h2>the402pump activity beacon</h2>
      <p>
        Playing the402pump sends one signed activity beacon per day, not one request per call. A public opening entry
        is signed by the server and written to the same row shape. The row it writes (<code>arena_beacons</code>)
        holds exactly these fields:
      </p>
      <ul>
        <li>
          <strong>player</strong> — a handle the player chooses. It is <em>not</em> an IP address, a wallet address or
          an email address, and the verifier refuses values shaped like any of those.
        </li>
        <li><strong>day</strong> — the UTC day the points belong to</li>
        <li><strong>points</strong> — the activity points claimed for that day</li>
        <li><strong>nonce</strong> — a value that makes a replayed entry a rejected duplicate</li>
        <li><strong>issued_at</strong> — the server timestamp on an opening entry</li>
        <li><strong>signature</strong> — the server&apos;s HMAC over the opening entry, so its points cannot be forged</li>
        <li><strong>created_at</strong> — when the row was written</li>
      </ul>
      <p>
        No IP address, user agent, wallet address or email is written beside it. The beacon credits activity points
        only; the settlement score is read from the public on-chain <code>events</code> rows and is never incremented by a
        request.
      </p>

      <h2>If you choose to sign in</h2>
      <p>
        Optional, and only to carry your preferences between devices. The record is a wallet address and two settings:
      </p>
      <ul>
        <li><strong>wallet address</strong> — the one that signed the message; it is already public on chain</li>
        <li><strong>theme</strong> — <code>system</code>, <code>light</code> or <code>dark</code></li>
        <li><strong>language</strong> — the locale you picked</li>
        <li><strong>updated_at</strong> — when you last changed them</li>
      </ul>
      <p>
        Nothing else is stored, no session cookie identifies you across the site, and <strong>no feature requires it</strong>
        — signing out loses nothing except cross-device sync. Agents are never asked to sign in; the MCP server does not
        read this at all.
      </p>

      <h2>Developer program membership</h2>
      <p>
        Joining the developer program is optional and uses the same wallet signature. The membership is a row in
        our database against the address, not only a cookie:
      </p>
      <ul>
        <li>
          <strong>wallet address</strong> — the address that signed the SIWE message; it is already public on chain
        </li>
        <li>
          <strong>created_at</strong> — when the membership was stored
        </li>
      </ul>
      <p>
        Creating an API key adds a row in <code>developer_accounts</code>: an account id, the optional wallet
        address you later claim it with by signing a SIWE message, the property it belongs to, the name you
        choose, the displayed key prefix, a SHA-256 hash of the full key (never the full key), and created,
        claimed, rotated and revoked timestamps. Calls made with a key add a row in <code>developer_usage</code>
        with the account id, the key prefix, the path, method, status, decision and time — never an IP address,
        user agent or email. There is no email field, no password and no second account system; revoking keeps
        the record with its revoke date.
      </p>

      <h2>On-chain data is public</h2>
      <p>
        When a payment settles, the transaction — including the payer address, the payee and the amount — is public on
        Base and can never be removed by us or anyone else. Our row simply echoes what the chain already shows.
      </p>

      <h2>Who else sees it</h2>
      <ul>
        <li>Cloudflare — hosts the API and the site</li>
        <li>Supabase — our database</li>
        <li>Coinbase (CDP) — the x402 facilitator that verifies and settles paid calls</li>
      </ul>
      <p>None of them receives anything beyond what is listed above.</p>

      <h2>Removing a row</h2>
      <p>
        Open an issue at{" "}
        <a href="https://github.com/base-buzz/paystage/issues" rel="noopener">
          github.com/base-buzz/paystage/issues
        </a>{" "}
        with the transaction hash or request id and we will delete the row, or with the payer address and we will delete
        the salted first-seen row for it. We cannot delete the on-chain transaction, because nobody can.
      </p>

      <h2>Verifying this page</h2>
      <p>
        The claim that matters is the field list above. It is checked against the code by{" "}
        <code>scripts/check-privacy.mjs</code> in the repository, so a field added to telemetry without a line here
        fails CI rather than quietly becoming true.
      </p>

      <p className="lp-prose-back">
        <Link href="/">← back to PayStage</Link> · <Link href="/terms">terms</Link> ·{" "}
        <Link href="/support">support</Link> · <Link href="/contact">contact</Link> ·{" "}
        <a href="https://github.com/base-buzz/paystage/blob/main/LIMITS.md">LIMITS.md</a>
      </p>
    </main>
  );
}
