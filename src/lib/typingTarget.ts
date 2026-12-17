const TEXT_FIELD = "input, textarea, select, [contenteditable]:not([contenteditable='false'])";

/**
 * Whether a key aimed at `target` lands in the code of a diff editor:
 * Monaco's own input, the hidden textarea it focuses when the code is
 * clicked or its EditContext `div`. Not a text field in a view zone inside
 * an editor (a comment or reply box).
 *
 * The hidden textarea calls `preventDefault` on every Escape it gets,
 * whether or not anything acts on it (monaco-editor 0.57,
 * textAreaEditContextInput.js), so from there a prevented Escape has not
 * been used.
 */
export function isDiffCodeTarget(target: EventTarget | null): boolean {
  return target instanceof Element
    && target.closest(".monaco-editor") !== null
    && target.closest(".alfredo-monaco-zone") === null;
}

/**
 * Whether a key aimed at `target` is typing into a text field, which
 * single-key shortcuts (`]`, `n`, `/`, Escape …) must leave alone.
 *
 * The code of a diff editor is not a text field here (`isDiffCodeTarget`):
 * the editors are read-only, so a key pressed in the code is a shortcut. A
 * text field in a view zone inside an editor (a comment or reply box) is one.
 */
export function isTypingTarget(target: EventTarget | null): boolean {
  return target instanceof Element && target.matches(TEXT_FIELD) && !isDiffCodeTarget(target);
}
