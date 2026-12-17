// monaco 0.56's exports map ("./*" → "./esm/vs/*.js") replaces the old
// esm/vs/... deep paths; the workers themselves still self-start on message.
import EditorWorker from "monaco-editor/editor/editor.worker.js?worker";
import TsWorker from "monaco-editor/language/typescript/ts.worker.js?worker";
import JsonWorker from "monaco-editor/language/json/json.worker.js?worker";
import CssWorker from "monaco-editor/language/css/css.worker.js?worker";
import HtmlWorker from "monaco-editor/language/html/html.worker.js?worker";

import type { editor } from "monaco-editor";

import { keepsDefaultKeybinding } from "./keybindings";
import { keepMonacoOnAppTheme } from "./theme";

type MonacoNamespace = typeof import("monaco-editor");

let monacoPromise: Promise<MonacoNamespace> | null = null;

declare global {
  interface Window {
    MonacoEnvironment?: { getWorker(_moduleId: string, label: string): Worker };
  }
}

export function loadMonaco(): Promise<MonacoNamespace> {
  if (monacoPromise) return monacoPromise;

  window.MonacoEnvironment = {
    getWorker(_moduleId, label) {
      switch (label) {
        case "typescript":
        case "javascript":
          return new TsWorker();
        case "json":
          return new JsonWorker();
        case "css":
        case "scss":
        case "less":
          return new CssWorker();
        case "html":
        case "handlebars":
        case "razor":
          return new HtmlWorker();
        default:
          return new EditorWorker();
      }
    },
  };

  // The grammars load with Monaco, not with the app: they are no use without it.
  monacoPromise = Promise.all([
    import("monaco-editor"),
    import("./grammars"),
    // @ts-expect-error Monaco ships no types for its internal modules.
    import("monaco-editor/platform/keybinding/common/keybindingsRegistry.js"),
    // @ts-expect-error Monaco ships no types for its internal modules.
    import("monaco-editor/base/common/platform.js"),
  ]).then(([monaco, { registerTomlAndErb }, { KeybindingsRegistry }, { isMacintosh }]) => {
    turnOffValidation(monaco);
    keepOnlyReadingKeys(monaco, (KeybindingsRegistry as DefaultKeybindings).getDefaultKeybindings(), isMacintosh);
    registerTomlAndErb(monaco.languages);
    keepMonacoOnAppTheme(monaco.editor);
    return monaco;
  });

  return monacoPromise;
}

/**
 * A diff is read, not edited: no language-service markers, no squiggles.
 *
 * With `diagnostics` off a language mode never creates its diagnostics
 * adapter. `setDiagnosticsOptions` / `setOptions({ validate: false })` would
 * hide the markers too, but keep the adapter, which still calls the language
 * worker for every model on every content change. Monaco 0.57's HTML mode has
 * no diagnostics adapter; the flag is set there so it stays off if one appears.
 */
function turnOffValidation({ typescript, json, css, html }: MonacoNamespace): void {
  withoutDiagnostics(typescript.typescriptDefaults);
  withoutDiagnostics(typescript.javascriptDefaults);
  withoutDiagnostics(json.jsonDefaults);
  withoutDiagnostics(css.cssDefaults);
  withoutDiagnostics(css.scssDefaults);
  withoutDiagnostics(css.lessDefaults);
  withoutDiagnostics(html.htmlDefaults);
}

function withoutDiagnostics<Mode extends { readonly diagnostics?: boolean }>(defaults: {
  readonly modeConfiguration: Mode;
  setModeConfiguration(modeConfiguration: Mode): void;
}): void {
  defaults.setModeConfiguration({ ...defaults.modeConfiguration, diagnostics: false });
}

/**
 * A default keybinding as monaco-editor 0.57 lists it
 * (`KeybindingsRegistry.getDefaultKeybindings`, keybindingsRegistry.js):
 * its keys already decoded for this platform.
 */
interface DefaultKeybinding {
  command: string;
  keybinding: { chords: KeyChord[] };
}

interface KeyChord {
  ctrlKey: boolean;
  shiftKey: boolean;
  altKey: boolean;
  metaKey: boolean;
  keyCode: number;
}

interface DefaultKeybindings {
  getDefaultKeybindings(): DefaultKeybinding[];
}

// The hover service adds this one when it is first used, after the defaults
// are read below (`hoverService.js`). ⌘K ⌘I with no condition: it would
// hold ⌘K anywhere in an editor, a comment box included.
const KEYBINDINGS_ADDED_LATER = ["workbench.action.showHover"];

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
function keepOnlyReadingKeys(monaco: MonacoNamespace, defaults: DefaultKeybinding[], isMac: boolean): void {
  const keyName = (chord: KeyChord) => monaco.KeyCode[chord.keyCode];
  const keptCommands = new Set<string>();
  const dropped: DefaultKeybinding[] = [];
  for (const rule of defaults) {
    if (keepsDefaultKeybinding(rule.command, rule.keybinding.chords.map(keyName))) keptCommands.add(rule.command);
    else dropped.push(rule);
  }

  const rules: editor.IKeybindingRule[] = dropped.map((rule) => ({
    command: `-${rule.command}`,
    // Only a command that keeps some of its keys needs the others named.
    keybinding: keptCommands.has(rule.command) ? encodedKeys(monaco, rule.keybinding.chords, isMac) : 0,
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
function encodedKeys({ KeyMod }: MonacoNamespace, chords: KeyChord[], isMac: boolean): number {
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
