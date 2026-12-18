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
        session cookie can remember the listing token (<code className="lp-code-nowrap">?from=</code>) you arrived from; it holds only that token
        and no identifier.

        Signing in is optional and exists for one reason — to remember your theme and language on another device. This
        page states exactly what a call records and exactly what an account would store.
      </p>

      <h2>The private payment rail for x402 sellers</h2>
      <p>
        A seller on <a href="https://mint402.xyz/">mint402.xyz</a> can select the <strong>private rail</strong> at mint
        time. The minted endpoint then accepts a <strong>Privacy Pass blind token</strong> (RFC 9577{" "}
        <code>PrivateToken</code> HTTP authentication, RFC 9578 issuance, RFC 9474 RSA blind signatures) and/or a{" "}
        <strong>Cashu ecash token</strong> beside the ordinary USDC <code>exact</code> rail. The property is narrow and
        exact: <strong>the on-chain deposit that bought a token is not linked to the call that redeemed it in our own
        application tables</strong> (<code>private_rail_deposits</code> and <code>private_rail_spends</code> below).
        It is <strong>not</strong> anonymity from the seller, the issuer, Cloudflare or the network, and it holds only
        under the logging assumptions stated here: our application writes neither the token nor its nullifier beside the
        deposit, and neither the transaction nor the payer beside the redemption. Cloudflare/network access logs,
        request metadata and timing remain visible and can correlate. The seller still knows who called and what was
        asked.
      </p>
      <h3>What is private</h3>
      <ul>
        <li>
          <strong>Deposit-to-call unlinkability in our log.</strong> A private call&rsquo;s redemption row records only a
          token nullifier (a hash), the rail name, the endpoint slug and a timestamp. The deposit row records the USDC
          transaction, payer and amount and has no token, proof, nullifier or secret column. The two rows are written to
          separate tables and cannot be joined directly.
        </li>
        <li>
          <strong>Blind issuance.</strong> With Privacy Pass the issuer signs a blinded message and later sees a separate
          serialized token; the blind RSA signature is what makes the token unlinkable to its issuance request
          cryptographically. With Cashu the mint signs blinded points and later verifies unblinded proofs; the deposit
          and the proof share no stored identifier.
        </li>
        <li>
          <strong>No chain call at redemption.</strong> A token is verified locally against the issuer or mint key, so
          the paid call does not touch the chain or the facilitator. A replayed token or proof is refused: the spend
          table&rsquo;s primary key (the nullifier) rejects it, and no handler answer is served.
        </li>
      </ul>
      <h3>What is still observable</h3>
      <ul>
        <li>
          <strong>The seller sees the caller&rsquo;s IP address, timestamp and call content.</strong> Cloudflare and our
          Worker see the request line, headers (including the bearer token itself), query, body, response status and
          latency. The token hides the deposit link, not the caller.
        </li>
        <li>
          <strong>The issuer still sees the deposit.</strong> On the hosted deployment mint402 is both issuer and seller.
          It sees the USDC payment and the issuance request at issuance time, and the redemption request later. The
          cryptography prevents deriving the token from the blinded issuance; it does not prevent <em>timing
          correlation</em>, especially with small batches, one buyer, a unique amount, or a single endpoint.
        </li>
        <li>
          <strong>Cashu proofs are bearer ecash and disclose their denominations.</strong> A token covering the price
          with power-of-two proofs reveals those amounts; overpayment is not refunded (there is no change), and a lost
          token is lost value. Our Cashu keyset is the legacy v3 secp256k1 NUT-00 format, unit <code>usd</code> at
          1e-6 USD, not the newer BLS12-381 v3 keysets.
        </li>
        <li>
          <strong>Replays are visible as replays.</strong> Presenting the same token twice is refused; the refusal and
          the original redemption carry the same nullifier. The refusal is also an oracle: a seller who already holds a
          token can learn whether it was spent, and a token is refused at another endpoint because the nullifier key is
          global in our store.
        </li>
        <li>
          <strong>A suspended endpoint refuses before any rail is redeemed.</strong> The takedown check runs before the
          private rail, so a call to a suspended endpoint gets HTTP 451 and the token is not spent. That refusal is an
          ordinary request outcome the seller and Worker can see, like any other call; it carries no deposit identifier.
        </li>
        <li>
          <strong>Traffic analysis, unique amounts and small sets.</strong> Request/response size and shape, a uniquely
          priced endpoint, the one-buyer case, and the number of proofs in a Cashu token can fingerprint an issuance or
          partition the anonymity set. Rotating issuer keys or <code>max-age</code>/challenge parameters frequently can
          shrink that set; our issuer has one key and a one-hour <code>max-age</code>, and each endpoint&rsquo;s
          challenge carries a redemption context derived from its slug and price, so a token cached for one endpoint
          does not answer another endpoint&rsquo;s challenge. The issuer signs blinded requests and cannot see which
          challenge a token request answers, so endpoint pricing is enforced at redemption, not at issuance.
        </li>
        <li>
          <strong>A shared backend or a misconfigured log can destroy the property.</strong> If the facilitator, issuer
          and seller share a database or an access log that records the blinded message with the tx hash (or the
          redemption with the deposit id), the rows can be joined outside these tables. The separation is in our code
          and schema; it is not a claim about logs we do not control.
        </li>
        <li>
          <strong>Bearer loss and cross-seller collusion.</strong> A token or Cashu proof is a bearer credential: losing
          it loses the value. Two sellers that share an issuer key or nullifier store can link redemptions across
          endpoints even though a deposit row has no token column.
        </li>
        <li>
          <strong>USDC <code>exact</code> is unchanged.</strong> Paying on that rail writes the on-chain payer and
          transaction to the payment path, so it does not give the unlinkability above.
        </li>
      </ul>
      <h3>Which rail gives what</h3>
      <table>
        <thead>
          <tr>
            <th>Rail</th>
            <th>Deposit</th>
            <th>Call</th>
            <th>Private property</th>
            <th>Residual</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <td>USDC <code>exact</code> (x402)</td>
            <td>On-chain payment, payer visible</td>
            <td>Signed payment header per call</td>
            <td>None: deposit and call are in the same payment path</td>
            <td>Payer, payee, amount and tx are public on Base</td>
          </tr>
          <tr>
            <td>Privacy Pass blind token</td>
            <td>One x402 USDC payment buys a blind token</td>
            <td><code>Authorization: PrivateToken</code>, verified locally against the issuer key</td>
            <td>Cryptographically unlinkable to the blinded issuance; replay refused by nullifier</td>
            <td>Caller IP/time/content; issuer timing and batch correlation; no refund for unused tokens</td>
          </tr>
          <tr>
            <td>Cashu ecash (legacy v3 format)</td>
            <td>One x402 USDC payment buys proofs</td>
            <td><code>X-Cashu: cashuA…</code>, proofs verified locally and marked spent</td>
            <td>Blinded proofs unlinkable to issuance; replay refused by secret hash</td>
            <td>Caller IP/time/content; issuer timing correlation; proof denominations; bearer loss; no change</td>
          </tr>
        </tbody>
      </table>
      <p>
        The standards advocacy note is{" "}
        <a href="https://github.com/base-buzz/paystage/blob/main/docs/positions/privacy-for-x402-sellers.md">
          Privacy for x402 sellers
        </a>
        . It names Privacy Pass and Cashu, and the x402 gap: x402 v2 has <code>exact</code>, <code>upto</code>,{" "}
        <code>batch-settlement</code> and <code>auth-capture</code>, and no blind-token or ecash scheme of its own.
      </p>

      <h2>What a call records</h2>
      <p>One row per call, in our own database:</p>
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
          <strong>channel</strong> — the listing token from <code className="lp-code-nowrap">?from=</code> on a listing URL, lowercased and limited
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
          <strong>batch settlement</strong> — when a paid call settles through a batch-settlement channel by cumulative
          voucher rather than a per-call transaction, the row carries three extra fields:{" "}
          <code>channel_id</code> (the public bytes32 channel identifier from the voucher),{" "}
          <code>settlement_kind</code> (<code>voucher</code>) and <code>settlement_statement</code> (the plain sentence
          that the call settled by a cumulative voucher against that channel, not a per-call transaction). Those three
          fields are absent on exact per-call rows, and a batch row stores no per-call transaction hash — the channel
          deposit and voucher are public on chain, like any other settlement. The channel id is not an IP address or a
          person, but it does link the calls settled through that channel to each other.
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
          visit only by putting <code className="lp-code-nowrap">?from=&lt;channel&gt;</code> on a URL that points at PayStage.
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
        App records you create add a row in <code>developer_apps</code>: an app id, the owning wallet address, the
        property it belongs to, the app name you choose, the displayed key prefix, a SHA-256 hash of the full app
        key (never the full key), a created timestamp and a revoke timestamp when you revoke it. There is no email
        field, no password and no second account system; revoking an app keeps the record with its revoke date.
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
