import type { Metadata } from "next";

import "@/components/deck/deck.css";

/**
 * `/mobile` — the landing page the promo bar points at.
 *
 * It is deliberately a page, not a form: the mobile build is not here yet, so the page says that and gives one way to
 * be told when it is — a mail link to the project mailbox. No form, no database, no waitlist that claims a queue it
 * cannot show.
 */
export const metadata: Metadata = {
  title: "the402pump on mobile — coming soon",
  description:
    "The the402pump mobile build is coming soon. Email the project team and we will tell you when it lands.",
  robots: { index: true, follow: true },
};

export default function MobilePage() {
  return (
    <div className="deck-shell deck-mobile" data-mobile-page>
      <main className="deck-mobile-main">
        <h1 className="deck-mobile-title">The mobile build is coming soon.</h1>
        <p className="deck-mobile-copy">
          Trade faster on the402pump. The mobile build is coming soon — email{" "}
          <a href="mailto:basebuzz69@gmail.com?subject=the402pump%20mobile%20build">the project team</a> and we will
          tell you when it lands.
        </p>
        <a className="deck-mobile-back" href="/">
          ← Back to the deck
        </a>
      </main>
    </div>
  );
}
