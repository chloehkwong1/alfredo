const TEXT_FIELD = "input, textarea, select, [contenteditable]:not([contenteditable='false'])";

/**
 * Whether a key aimed at `target` is typing into a text field, which
 * single-key shortcuts (`]`, `n`, `/`, Escape …) must leave alone.
 *
 * Monaco's own input is not a text field here: the hidden textarea it
 * focuses when the code is clicked, or its EditContext `div`. The diff
 * editors are read-only, so a key pressed in the code is a shortcut. A text
 * field in a view zone inside an editor (a comment or reply box) is one.
 */
export function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof Element) || !target.matches(TEXT_FIELD)) return false;
  const inMonacoCode = target.closest(".monaco-editor") !== null && target.closest(".alfredo-monaco-zone") === null;
  return !inMonacoCode;
}
