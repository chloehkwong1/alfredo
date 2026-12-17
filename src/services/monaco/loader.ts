// monaco 0.56's exports map ("./*" → "./esm/vs/*.js") replaces the old
// esm/vs/... deep paths; the workers themselves still self-start on message.
import EditorWorker from "monaco-editor/editor/editor.worker.js?worker";
import TsWorker from "monaco-editor/language/typescript/ts.worker.js?worker";
import JsonWorker from "monaco-editor/language/json/json.worker.js?worker";
import CssWorker from "monaco-editor/language/css/css.worker.js?worker";
import HtmlWorker from "monaco-editor/language/html/html.worker.js?worker";

import { keepOnlyReadingKeys } from "./keybindings";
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
    keepOnlyReadingKeys(monaco, KeybindingsRegistry, isMacintosh);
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
