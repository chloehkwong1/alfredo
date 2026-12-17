import type { editor } from "monaco-editor";

// Types only: Monaco itself stays out of the app's main bundle. The loader
// hands in the loaded Monaco and its keybinding registry.
type MonacoNamespace = typeof import("monaco-editor");
type KeyModifiers = MonacoNamespace["KeyMod"];

/**
 * A default keybinding as monaco-editor 0.57 lists it
 * (`KeybindingsRegistry.getDefaultKeybindings`, keybindingsRegistry.js):
 * its keys already decoded for this platform.
 */
export interface DefaultKeybinding {
  command: string;
  keybinding: { chords: KeyChord[] };
}

export interface KeyChord {
  ctrlKey: boolean;
  shiftKey: boolean;
  altKey: boolean;
  metaKey: boolean;
  keyCode: number;
}

/** Monaco's `KeybindingsRegistry` (keybindingsRegistry.js), as far as it is used here. */
export interface DefaultKeybindingRegistry {
  getDefaultKeybindings(): DefaultKeybinding[];
}

// The keys that move through the code, by Monaco `KeyCode` name.
const NAVIGATION_KEYS = new Set(["UpArrow", "DownArrow", "LeftArrow", "RightArrow", "Home", "End", "PageUp", "PageDown"]);

// Monaco's commands that move the cursor or the selection (`cursorDown`,
// `cursorWordLeftSelect`, `cursorPageUp` …) or scroll (`scrollPageDown` …).
const MOVES_OR_SCROLLS = /^(cursor|scroll)/;

// The hover service adds this one when it is first used, after the defaults
// are read (`hoverService.js:97`). ⌘K ⌘I with no condition: it would hold ⌘K
// anywhere in an editor, a comment box included.
//
// On a Monaco upgrade, list the keybindings registered after load again:
//   grep -rn -e "KeybindingsRegistry.register" -e "registerKeybindingRule(" -e "registerCommandAndKeybindingRule(" -e "registerAction2(" node_modules/monaco-editor/esm/vs
// and add here every one made from a constructor or method that runs when a
// service or an editor is created, rather than when its module loads. In
// 0.57 that is hoverService.js:97 alone.
const KEYBINDINGS_ADDED_LATER = ["workbench.action.showHover"];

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
 * Select All is not kept as Monaco binds it: `keepOnlyReadingKeys` binds it
 * again for the code alone, so that ⌘A in a comment box is the browser's.
 */
export function keepsDefaultKeybinding(command: string, keys: readonly string[]): boolean {
  return keys.length === 1 && NAVIGATION_KEYS.has(keys[0]) && MOVES_OR_SCROLLS.test(command);
}

/**
 * The diff view's editors keep only the keys that reading needs
 * (`keepsDefaultKeybinding`); every other default keybinding is removed. A
 * key that matches nothing in Monaco is left to bubble to Alfredo's own
 * shortcuts on the window, so ⌘K, ⌘⇧\, ⌃F, Escape, F7 and the rest work with
 * the focus in the code, and Monaco's own panels (find, go to line, quick
 * outline, command palette …) never open. Monaco has no option for any of it.
 * The rules hold for every Monaco editor in the app, and the diff view's
 * read-only editors are the only ones it has.
 *
 * A "-command" rule with no key removes every default keybinding of the
 * command; with a key, only that one. Select All is bound again for the
 * code alone: Monaco's binding also runs in a comment box inside an editor,
 * where it would select through `execCommand` instead of the browser.
 */
export function keepOnlyReadingKeys(
  monaco: MonacoNamespace,
  registry: DefaultKeybindingRegistry,
  isMac: boolean,
): void {
  const keyName = (chord: KeyChord) => monaco.KeyCode[chord.keyCode];
  const keptCommands = new Set<string>();
  const dropped: DefaultKeybinding[] = [];
  for (const rule of registry.getDefaultKeybindings()) {
    if (keepsDefaultKeybinding(rule.command, rule.keybinding.chords.map(keyName))) keptCommands.add(rule.command);
    else dropped.push(rule);
  }

  const rules: editor.IKeybindingRule[] = dropped.map((rule) => ({
    command: `-${rule.command}`,
    // Only a command that keeps some of its keys needs the others named.
    keybinding: keptCommands.has(rule.command) ? encodedKeys(monaco.KeyMod, rule.keybinding.chords, isMac) : 0,
  }));
  for (const command of KEYBINDINGS_ADDED_LATER) rules.push({ command: `-${command}`, keybinding: 0 });
  rules.push({
    command: "editor.action.selectAll",
    keybinding: monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyA,
    when: "editorTextFocus",
  });
  monaco.editor.addKeybindingRules(rules);
}

/**
 * A decoded keybinding in the number `addKeybindingRules` takes, where
 * `KeyMod.CtrlCmd` is ⌘ on a Mac and Ctrl elsewhere, and `KeyMod.WinCtrl`
 * the other one (`createSimpleKeybinding`, base/common/keybindings.js).
 */
export function encodedKeys(KeyMod: KeyModifiers, chords: readonly KeyChord[], isMac: boolean): number {
  const [first, second] = chords.map((chord) => {
    const ctrlCmd = isMac ? chord.metaKey : chord.ctrlKey;
    const winCtrl = isMac ? chord.ctrlKey : chord.metaKey;
    return (ctrlCmd ? KeyMod.CtrlCmd : 0)
      | (winCtrl ? KeyMod.WinCtrl : 0)
      | (chord.shiftKey ? KeyMod.Shift : 0)
      | (chord.altKey ? KeyMod.Alt : 0)
      | chord.keyCode;
  });
  return second === undefined ? first : KeyMod.chord(first, second);
}
