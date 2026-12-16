// monaco 0.56's exports map ("./*" → "./esm/vs/*.js") replaces the old
// esm/vs/... deep paths; the workers themselves still self-start on message.
import EditorWorker from "monaco-editor/editor/editor.worker.js?worker";
import TsWorker from "monaco-editor/language/typescript/ts.worker.js?worker";
import JsonWorker from "monaco-editor/language/json/json.worker.js?worker";
import CssWorker from "monaco-editor/language/css/css.worker.js?worker";
import HtmlWorker from "monaco-editor/language/html/html.worker.js?worker";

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
  monacoPromise = Promise.all([import("monaco-editor"), import("./grammars")]).then(
    ([monaco, { registerTomlAndErb }]) => {
      turnOffValidation(monaco);
      removeDefaultKeys(monaco, FIND_AND_COMMAND_PALETTE_COMMANDS);
      removeDefaultKeys(monaco, F7_COMMANDS);
      registerTomlAndErb(monaco.languages);
      keepMonacoOnAppTheme(monaco.editor);
      return monaco;
    },
  );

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

// Every Monaco command with a default key that opens the find widget (⌘F,
// ⌘G / F3, ⌘E, ⌥⌘F …) or flashes its options overlay: the find toggles
// (⌥⌘C / W / R / L / P) and the multi-cursor "find match" commands (⌘D,
// ⌘K ⌘D, ⇧⌘L). Plus the F1 command palette, which lists "Find".
const FIND_AND_COMMAND_PALETTE_COMMANDS = [
  "actions.find",
  "actions.findWithSelection",
  "editor.action.startFindReplaceAction",
  "editor.action.nextMatchFindAction",
  "editor.action.previousMatchFindAction",
  "editor.action.nextSelectionMatchFindAction",
  "editor.action.previousSelectionMatchFindAction",
  "toggleFindCaseSensitive",
  "toggleFindWholeWord",
  "toggleFindRegex",
  "toggleFindInSelection",
  "togglePreserveCase",
  "editor.action.addSelectionToNextFindMatch",
  "editor.action.moveSelectionToNextFindMatch",
  "editor.action.selectHighlights",
  "editor.action.quickCommand",
];

// Monaco's four commands on F7 / ⇧F7. In a diff editor the key opens the
// accessible diff viewer, a line-by-line panel over the editor; with the
// cursor on a highlighted word it jumps to the word's next occurrence.
// Alfredo's F7 goes to the next / previous change (ChangesView).
const F7_COMMANDS = [
  "editor.action.accessibleDiffViewer.next",
  "editor.action.accessibleDiffViewer.prev",
  "editor.action.wordHighlight.next",
  "editor.action.wordHighlight.prev",
];

/**
 * Alfredo has its own search bar, so Monaco's find widget must never open,
 * and its own meaning for F7. Monaco has no option for either; a "-command"
 * rule with no key removes every default keybinding of the command, on every
 * platform. The keys then match nothing in Monaco, which leaves the event to
 * bubble to Alfredo's own window-level shortcuts.
 */
function removeDefaultKeys(monaco: MonacoNamespace, commands: string[]): void {
  monaco.editor.addKeybindingRules(
    commands.map((command) => ({ keybinding: 0, command: `-${command}` })),
  );
}
