/**
 * The 36px promo bar above the top nav.
 *
 * It is a real link, not a dismissible banner: the sentence itself is the target, and it points at the `/mobile`
 * page that says the mobile build is coming soon. Full width, same shell, on every deck view.
 */
export function DeckPromoBar() {
  return (
    <div className="deck-promo" data-deck-promo>
      <a href="/mobile">Trade faster. the402pump is better on mobile.</a>
    </div>
  );
}
