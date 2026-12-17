// The keys that move through the code, by Monaco `KeyCode` name.
const NAVIGATION_KEYS = new Set(["UpArrow", "DownArrow", "LeftArrow", "RightArrow", "Home", "End", "PageUp", "PageDown"]);

// Monaco's commands that move the cursor or the selection (`cursorDown`,
// `cursorWordLeftSelect`, `cursorPageUp` …) or scroll (`scrollPageDown` …).
const MOVES_OR_SCROLLS = /^(cursor|scroll)/;

/**
 * Whether one of Monaco's default keybindings stays bound in the diff view's
 * editors. They are read-only, so they keep what reading needs: moving the
 * cursor and the selection, and scrolling, with the arrows, Home, End, Page Up
 * and Page Down, whatever the modifiers. Every other default is removed, so
 * that its key reaches Alfredo's shortcuts on the window: Monaco stops every
 * key that one of its keybindings matches, and after the first key of a
 * two-key chord (⌘K) it stops the next key as well.
 *
 * `keys` names each key of the keybinding in order, by Monaco `KeyCode` name.
 * Select All is not kept as Monaco binds it: the loader binds it again for
 * the code alone, so that ⌘A in a comment box is the browser's.
 */
export function keepsDefaultKeybinding(command: string, keys: readonly string[]): boolean {
  return keys.length === 1 && NAVIGATION_KEYS.has(keys[0]) && MOVES_OR_SCROLLS.test(command);
}
