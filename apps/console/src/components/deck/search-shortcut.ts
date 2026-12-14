/**
 * The `⌘K` / `Ctrl-K` binding, kept out of React so it can be asserted without a DOM.
 *
 * A keyboard hint that does nothing is the same lie as a dead nav item, so the shortcut is either real or absent.
 * `DeckTopBar` calls `bindSearchShortcut(window, input)` in an effect; the test calls it with a fake event target and
 * asserts the search field received focus.
 */
export interface ShortcutEventTarget {
  addEventListener(type: "keydown", listener: (event: ShortcutEvent) => void): void;
  removeEventListener(type: "keydown", listener: (event: ShortcutEvent) => void): void;
}

export interface ShortcutEvent {
  key?: string;
  metaKey?: boolean;
  ctrlKey?: boolean;
  preventDefault(): void;
}

export interface ShortcutInput {
  focus(): void;
  select?(): void;
}

/** Returns the unbind function, so an effect cleanup can remove exactly the listener it added. */
export function bindSearchShortcut(target: ShortcutEventTarget, input: ShortcutInput | null): () => void {
  if (!input) return () => {};
  const onKey = (event: ShortcutEvent) => {
    if ((event.metaKey || event.ctrlKey) && (event.key ?? "").toLowerCase() === "k") {
      event.preventDefault();
      input.focus();
      input.select?.();
    }
  };
  target.addEventListener("keydown", onKey);
  return () => target.removeEventListener("keydown", onKey);
}
