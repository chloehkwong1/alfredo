import type { editor } from "monaco-editor";
import type { DiffViewMode } from "../../types";
import { changedLinesEdit, modifiedLineForOriginal, withGitLineBreaks } from "./decorations";
import type { loadMonaco } from "./loader";
import type { DiffLayout } from "./renderer";

export type MonacoDiffMode = Extract<DiffViewMode, "inline" | "side-by-side">;

type Monaco = Awaited<ReturnType<typeof loadMonaco>>;

/**
 * The editors drawing one file. A changed or renamed file is a diff editor,
 * with both sides. An added or deleted file has one side, so it is one plain
 * editor: `modified` for an added file, `original` for a deleted one.
 * Everything placed on a file's lines goes through `original` / `modified`,
 * whichever kind of file it is.
 */
export interface DiffSurface {
  original: editor.ICodeEditor | null;
  modified: editor.ICodeEditor | null;
  diffEditor: editor.IStandaloneDiffEditor | null;
  /**
   * Shows a line that is folded away with the unchanged lines around it:
   * the fold opens from its nearer end, as far as the line. A line that
   * already shows is left as it is, and so are the cursor and the scroll
   * position. Only a diff editor folds anything.
   */
  revealLine(side: "original" | "modified", lineNumber: number): void;
  /**
   * Changes the layout the editors were mounted for, keeping the editors:
   * what is drawn under their lines, and whatever a reader is typing there,
   * stays. "fill": they scroll themselves. "stacked": they leave scrolling
   * to the page. How tall their element is, is the caller's business.
   */
  setLayout(layout: DiffLayout): void;
  /** Disposes the editors and their models. */
  dispose(): void;
}

/**
 * Runs `then` once Monaco has worked out the surface's first diff: at once
 * when it already has, and for a one-sided file, which has none to work out.
 * Returns the way to stop waiting.
 *
 * Until then nothing is folded, and scrolling would be undone when the folds
 * appear: Monaco keeps the view where it is by its first line, and that line
 * is most often one that gets folded.
 */
export function afterFirstDiff(surface: DiffSurface, then: () => void): () => void {
  const diffEditor = surface.diffEditor;
  if (!diffEditor || diffEditor.getLineChanges() !== null) {
    then();
    return () => {};
  }
  const firstDiff = diffEditor.onDidUpdateDiff(() => {
    if (diffEditor.getLineChanges() === null) return;
    firstDiff.dispose();
    then();
  });
  return () => firstDiff.dispose();
}

/**
 * `DiffEditorViewModel.ensureModifiedLineIsVisible` (monaco-editor 0.57,
 * `diffEditorViewModel.js`): what Monaco itself runs to keep the cursor's
 * line out of a fold. `monaco.d.ts` leaves it out, and the only way to it
 * that is typed is to move the cursor. Optional, so that a Monaco without it
 * reveals nothing instead of throwing; a development build says so once.
 */
interface UnfoldsToLine {
  ensureModifiedLineIsVisible?: (lineNumber: number, preference: number, transaction: undefined) => void;
}

// `RevealPreference.FromCloserSide`, in the same file.
const FROM_NEARER_END = 0;

let warnedCannotUnfold = false;

/**
 * Which input mode Monaco uses, for checking both: `localStorage
 * "alfredo:monaco-edit-context"` set to "0" forces the hidden textarea, "1"
 * the EditContext API. Unset leaves Monaco's default.
 */
function editContextOverride(): boolean | undefined {
  try {
    const value = window.localStorage.getItem("alfredo:monaco-edit-context");
    return value === "1" ? true : value === "0" ? false : undefined;
  } catch {
    // storage unavailable: Monaco's default
    return undefined;
  }
}

/**
 * Who scrolls up and down: the editor, or the page it is on.
 *
 * `vertical` and `handleMouseWheel` take effect on a live editor too
 * (`editorScrollbar.js`, `onConfigurationChanged`), which is how `setLayout`
 * changes them. `alwaysConsumeMouseWheel` does not: Monaco reads it once,
 * when the editor is created. It only matters while the editor handles the
 * wheel, where it decides whether a turn of the wheel past the end of the
 * text is kept from the page. So editors mounted on a page of cards and then
 * made to fill the view let such a turn through, to a page that has nowhere
 * to scroll.
 */
function scrollbarFor(layout: DiffLayout): editor.IEditorScrollbarOptions {
  return layout === "fill"
    // The host is as tall as the card body, so the editor scrolls itself.
    ? { vertical: "auto", handleMouseWheel: true }
    // Disable Monaco's internal vertical scroll so the host page handles it.
    // Host height is sized to content, so there is nothing to scroll inside
    // the editor — but Monaco still captures wheel events by default.
    : { vertical: "hidden", alwaysConsumeMouseWheel: false, handleMouseWheel: false };
}

/**
 * The strip beside a diff editor's scrollbar with a mark for each change. It
 * maps the whole file onto the editor's height, which only means something
 * when the editor scrolls.
 */
function overviewRulerFor(layout: DiffLayout): editor.IDiffEditorOptions {
  return { renderOverviewRuler: layout === "fill" };
}

/** What every editor in the diff view is set up with, one-sided or two. */
function editorOptions(layout: DiffLayout): editor.IEditorConstructionOptions {
  return {
    readOnly: true,
    // Marks Monaco's hidden input textarea `readonly`, so typing never
    // reaches the editor. Its EditContext input has no such switch.
    domReadOnly: true,
    contextmenu: false,
    editContext: editContextOverride(),
    lineNumbers: "on",
    // A click on a line's number starts a comment on the line
    // (`useCommentGutter`); it does not select the line as well.
    selectOnLineNumbers: false,
    glyphMargin: false,
    folding: true,
    lineDecorationsWidth: 12,
    renderLineHighlight: "none",
    bracketPairColorization: { enabled: true },
    guides: { bracketPairs: false, indentation: true },
    wordWrap: "on",
    // Same density as the legacy renderer's `font-mono text-xs leading-5`.
    fontFamily: getComputedStyle(document.documentElement).getPropertyValue("--font-mono").trim(),
    fontSize: 12,
    lineHeight: 20,
    minimap: { enabled: false },
    scrollBeyondLastLine: false,
    automaticLayout: true,
    scrollbar: scrollbarFor(layout),
    showFoldingControls: "always",
    // Nothing here asks a language service: no hover cards, inlay hints,
    // colour swatches, same-symbol highlights, links, CodeLens, parameter
    // hints or suggestions. The language modes register no providers for
    // them either (`loader.ts`); these keep the editor from looking for one,
    // and from asking the editor worker for links, colours and word ranges
    // on its own. (Lightbulbs need no option: a read-only editor never
    // computes code actions, `codeActionModel.js`.)
    hover: { enabled: "off" },
    inlayHints: { enabled: "off" },
    colorDecorators: false,
    occurrencesHighlight: "off",
    links: false,
    codeLens: false,
    parameterHints: { enabled: false },
    quickSuggestions: false,
  };
}

/**
 * Wrapping breaks hideUnchangedRegions in side-by-side (wrapped lines
 * mis-align across panes, so Monaco can't safely collapse runs of unchanged
 * code). Wrap only when rendering inline.
 */
export function viewModeOptions(viewMode: MonacoDiffMode): editor.IDiffEditorOptions {
  return {
    renderSideBySide: viewMode === "side-by-side",
    // Side by side at any width, as the legacy renderer is. Left on, Monaco
    // draws a diff editor 900px wide or less inline whatever is asked for.
    useInlineViewWhenSpaceIsLimited: false,
    diffWordWrap: viewMode === "side-by-side" ? "off" : "inherit",
  };
}

/**
 * Runs of unchanged lines are folded away, unless the whole file is asked
 * for. Folding again after that starts from every region closed.
 */
export function unchangedRegionOptions(showFullFile: boolean): editor.IDiffEditorOptions {
  return {
    hideUnchangedRegions: {
      enabled: !showFullFile,
      minimumLineCount: 3,
      contextLineCount: 3,
      revealLineCount: 20,
    },
  };
}

export function mountDiffEditor(
  monaco: Monaco,
  host: HTMLElement,
  original: string,
  modified: string,
  language: string,
  view: { viewMode: MonacoDiffMode; layout: DiffLayout; showFullFile: boolean },
): DiffSurface {
  const originalModel = monaco.editor.createModel(withGitLineBreaks(original), language);
  const modifiedModel = monaco.editor.createModel(withGitLineBreaks(modified), language);
  const diffEditor = monaco.editor.createDiffEditor(host, {
    ...editorOptions(view.layout),
    ...viewModeOptions(view.viewMode),
    ...unchangedRegionOptions(view.showFullFile),
    ...overviewRulerFor(view.layout),
    // A diff editor turns sticky scroll off on its sides only while unchanged
    // regions are folded (`diffEditorEditors.js`, `_adjustOptionsForSubEditor`).
    // Off with the whole file shown too, as in every other editor in the view.
    stickyScroll: { enabled: false },
    originalEditable: false,
    renderIndicators: false,
    renderMarginRevertIcon: false,
    diffAlgorithm: "advanced",
    // A change of the white space at the ends of a line is a change: git's
    // hunks list it, and in Ruby, YAML or Python it is one. Left on (the
    // default), Monaco would call such lines unchanged, draw them without a
    // tint and fold them away.
    ignoreTrimWhitespace: false,
    // Without these, Monaco silently bails on large diffs (default
    // maxComputationTime is 5s, maxFileSize is 50MB) and falls back to
    // "no diff" — which leaves hideUnchangedRegions with nothing to
    // collapse, so a 16k-line file with 18 changes renders in full.
    // 0 disables each limit. Trade-off: a pathological diff keeps the
    // editor worker busy, and the file undiffed, for as long as it takes.
    maxComputationTime: 0,
    maxFileSize: 0,
  });
  // The view model is what knows the folds. Made here instead of by
  // `setModel`, the editor does not own it: `dispose` below does.
  const viewModel: editor.IDiffEditorViewModel & UnfoldsToLine = diffEditor.createViewModel({
    original: originalModel,
    modified: modifiedModel,
  });
  diffEditor.setModel(viewModel);
  let layout = view.layout;
  return {
    original: diffEditor.getOriginalEditor(),
    modified: diffEditor.getModifiedEditor(),
    diffEditor,
    setLayout(next) {
      if (next === layout) return;
      layout = next;
      // The diff editor hands the scrollbar options on to both of its sides
      // (`diffEditorEditors.js`), and draws or drops the overview ruler as
      // its option changes (`diffEditorWidget.js`, `_overviewRulerPart`).
      diffEditor.updateOptions({ scrollbar: scrollbarFor(next), ...overviewRulerFor(next) });
    },
    revealLine(side, lineNumber) {
      // A fold hides the same unchanged lines on both sides, so an old-side
      // line is shown by showing the new-side line it is. Monaco's way in from
      // the old side (`ensureOriginalLineIsVisible`, which calls
      // `UnchangedRegion.showOriginalLine`) miscounts in 0.57: for a line near
      // the middle of a fold it opens too few lines to reach it.
      const modifiedLine = side === "modified"
        ? lineNumber
        : modifiedLineForOriginal(diffEditor.getLineChanges() ?? [], lineNumber);
      if (modifiedLine === null) return;
      if (viewModel.ensureModifiedLineIsVisible) {
        viewModel.ensureModifiedLineIsVisible(modifiedLine, FROM_NEARER_END, undefined);
      } else if (import.meta.env.DEV && !warnedCannotUnfold) {
        warnedCannotUnfold = true;
        console.warn(
          "[monaco] The diff view model has no ensureModifiedLineIsVisible: a comment on a folded line stays folded away.",
        );
      }
    },
    dispose() {
      // The editor first: Monaco reports a model disposed under a live diff
      // editor as a bug.
      diffEditor.dispose();
      viewModel.dispose();
      originalModel.dispose();
      modifiedModel.dispose();
    },
  };
}

// Monaco's own classes for an added and a removed line in a diff editor
// (`diffEditor/registrations.contribution.js`). They paint the line and its
// gutter with the theme's `diffEditor.insertedLineBackground` /
// `removedLineBackground`, so a one-sided file looks like the changed lines of
// any other file and follows the app theme with them.
const ADDED_LINE: editor.IModelDecorationOptions = {
  isWholeLine: true,
  className: "line-insert",
  marginClassName: "gutter-insert",
};
const DELETED_LINE: editor.IModelDecorationOptions = {
  isWholeLine: true,
  className: "line-delete",
  marginClassName: "gutter-delete",
};

/**
 * An added or deleted file: the one side it has, every line tinted as added
 * or removed. A diff editor would set it against an empty other side, which
 * draws as a stray changed line 1 for an added file and, inline, as one
 * block of a deleted file's whole text that Monaco cannot draw in part.
 */
export function mountOneSidedEditor(
  monaco: Monaco,
  host: HTMLElement,
  side: "original" | "modified",
  text: string,
  language: string,
  mountedLayout: DiffLayout,
): DiffSurface {
  let layout = mountedLayout;
  const model = monaco.editor.createModel(withGitLineBreaks(text), language);
  const oneSided = monaco.editor.create(host, {
    ...editorOptions(layout),
    model,
    // What a diff editor sets on each of its sides whatever it is given
    // (`diffEditorEditors.js`, `_adjustOptionsForSubEditor`). Without them a
    // one-sided file would grow fold arrows and sticky scroll that no other
    // file in the view has.
    folding: false,
    stickyScroll: { enabled: false },
    fixedOverflowWidgets: true,
  });

  const tint = oneSided.createDecorationsCollection();
  const tintEveryLine = () => {
    // The file's lines, not the empty one Monaco numbers after a final line
    // break (the only line of an empty file).
    const lineCount = model.getLineCount();
    const lastLine = model.getLineLength(lineCount) === 0 ? lineCount - 1 : lineCount;
    tint.set(lastLine === 0 ? [] : [{
      range: { startLineNumber: 1, startColumn: 1, endLineNumber: lastLine, endColumn: 1 },
      options: side === "modified" ? ADDED_LINE : DELETED_LINE,
    }]);
  };
  tintEveryLine();
  const tintOnChange = model.onDidChangeContent(tintEveryLine);

  return {
    original: side === "original" ? oneSided : null,
    modified: side === "modified" ? oneSided : null,
    diffEditor: null,
    revealLine() {},
    setLayout(next) {
      if (next === layout) return;
      layout = next;
      oneSided.updateOptions({ scrollbar: scrollbarFor(next) });
    },
    dispose() {
      tintOnChange.dispose();
      oneSided.dispose();
      model.dispose();
    },
  };
}

/**
 * Make an editor show `text`, changing only the lines that differ. Not
 * `setValue`: that drops everything Monaco tracks by position in the model,
 * including which unchanged regions the reader opened, so the next diff
 * would unfold every one of them. A one-sided file has no editor, and no
 * text, for its other side.
 *
 * Here and where the editors are mounted is where a file's text enters a
 * model, always through `withGitLineBreaks`: a model's line N is then the
 * line git calls N.
 */
export function showText(side: editor.ICodeEditor | null, text: string | null): void {
  const model = side?.getModel();
  if (!model || text == null) return;
  const edit = changedLinesEdit(model.getLinesContent(), withGitLineBreaks(text));
  if (edit) model.applyEdits([edit]);
}
