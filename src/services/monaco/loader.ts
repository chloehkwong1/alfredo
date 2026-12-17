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

/**
 * Monaco, loaded once and set up for the diff view. A load that fails (a
 * chunk that cannot be fetched) rejects, and is forgotten: the next call
 * tries again.
 */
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
  const loading = Promise.all([
    import("monaco-editor"),
    import("./grammars"),
    // @ts-expect-error Monaco ships no types for its internal modules.
    import("monaco-editor/platform/keybinding/common/keybindingsRegistry.js"),
    // @ts-expect-error Monaco ships no types for its internal modules.
    import("monaco-editor/base/common/platform.js"),
  ]).then(([monaco, { registerGrammars }, { KeybindingsRegistry }, { isMacintosh }]) => {
    turnOffLanguageServices(monaco);
    keepOnlyReadingKeys(monaco, KeybindingsRegistry, isMacintosh);
    registerGrammars(monaco.languages);
    keepMonacoOnAppTheme(monaco.editor);
    return monaco;
  });
  monacoPromise = loading;
  loading.catch(() => {
    if (monacoPromise === loading) monacoPromise = null;
  });

  return loading;
}

/**
 * A diff is read, not edited: no language service at all. Hover types,
 * go-to-definition, inlay hints, colour swatches, outlines and markers each
 * come from a provider that a language mode registers, and every one of them
 * asks the mode's worker (TypeScript's is 6.9 MB, and JSON's takes a copy of
 * both sides of a file). A mode registers only the providers whose flag is
 * set, so with every flag off it never starts its worker.
 *
 * The flags must be off before a model of the language exists: the
 * TypeScript, CSS and HTML modes read them once, when the first one is
 * created (`setupMode` in `languages/features/typescript/tsMode.js`,
 * `css/cssMode.js`, `html/htmlMode.js`).
 *
 * JSON keeps `tokens`: Monaco has no Monarch grammar for it, and that flag is
 * its tokeniser (`json/jsonMode.js`), which runs on the page, not in a worker.
 * Every other language here is coloured by its Monarch grammar.
 *
 * The plain editor worker still starts: it computes the diff.
 */
function turnOffLanguageServices({ typescript, json, css, html }: MonacoNamespace): void {
  withEveryFeatureOff(typescript.typescriptDefaults);
  withEveryFeatureOff(typescript.javascriptDefaults);
  withEveryFeatureOff(json.jsonDefaults, { tokens: true });
  withEveryFeatureOff(css.cssDefaults);
  withEveryFeatureOff(css.scssDefaults);
  withEveryFeatureOff(css.lessDefaults);
  withEveryFeatureOff(html.htmlDefaults);
}

function withEveryFeatureOff<Mode extends object>(
  defaults: { readonly modeConfiguration: Mode; setModeConfiguration(modeConfiguration: Mode): void },
  kept: Partial<Mode> = {},
): void {
  // Monaco's defaults name every flag a mode has, each set to `true`.
  const off = Object.fromEntries(Object.keys(defaults.modeConfiguration).map((feature) => [feature, false]));
  defaults.setModeConfiguration({ ...(off as Mode), ...kept });
}
