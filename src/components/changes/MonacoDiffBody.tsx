import { useEffect, useRef } from "react";
import type { editor } from "monaco-editor";
import type { DiffFile, DiffViewMode } from "../../types";
import type { DiffContent } from "../../hooks/useDiffContent";
import { loadMonaco } from "../../services/monaco/loader";
import { changedLinesEdit, isRenderable, surfaceKindFor } from "../../services/monaco/decorations";
import { pathToLanguageId } from "../../services/monaco/languages";

export type MonacoDiffMode = Extract<DiffViewMode, "inline" | "side-by-side">;

export interface MonacoDiffBodyProps {
  file: DiffFile;
  /** The file's full text on each side (`null` where there is none to draw),
   *  or why there is none yet. */
  content: DiffContent;
  viewMode: MonacoDiffMode;
}

type Monaco = Awaited<ReturnType<typeof loadMonaco>>;

/**
 * The editors drawing one file. A changed or renamed file is a diff editor,
 * with both sides. An added or deleted file has one side, so it is one plain
 * editor: `modified` for an added file, `original` for a deleted one.
 * Everything placed on a file's lines goes through `original` / `modified`,
 * whichever kind of file it is.
 */
interface DiffSurface {
  original: editor.ICodeEditor | null;
  modified: editor.ICodeEditor | null;
  diffEditor: editor.IStandaloneDiffEditor | null;
  /** Disposes the editors and their models. */
  dispose(): void;
}

function debugEnabled(): boolean {
  return typeof window !== "undefined"
    && window.localStorage.getItem("alfredo:monaco-debug") === "1";
}

/**
 * Which input mode Monaco uses, for checking both: `localStorage
 * "alfredo:monaco-edit-context"` set to "0" forces the hidden textarea, "1"
 * the EditContext API. Unset leaves Monaco's default.
 */
function editContextOverride(): boolean | undefined {
  const value = window.localStorage.getItem("alfredo:monaco-edit-context");
  return value === "1" ? true : value === "0" ? false : undefined;
}

/**
 * Per-editor instrumentation: logs content size, visible ranges, line count,
 * and view-zone count whenever they change. Enable with
 * `localStorage.setItem("alfredo:monaco-debug","1")` and reload.
 */
function attachProbe(
  path: string,
  side: "original" | "modified",
  ed: editor.ICodeEditor,
): { dispose(): void }[] {
  const tag = `[monaco:${path}:${side}]`;
  const t0 = performance.now();
  const stamp = () => `${(performance.now() - t0).toFixed(0)}ms`;
  const snapshot = (event: string) => {
    const model = ed.getModel();
    const lineCount = model ? model.getLineCount() : 0;
    const contentHeight = ed.getContentHeight();
    const layoutHeight = ed.getLayoutInfo().height;
    const visible = ed.getVisibleRanges().map((r) => `${r.startLineNumber}-${r.endLineNumber}`).join(",");
    // eslint-disable-next-line no-console
    console.log(
      `${tag} ${stamp()} ${event} lines=${lineCount} contentH=${contentHeight} layoutH=${layoutHeight} visible=[${visible}]`,
    );
  };
  snapshot("mount");
  const disposables = [
    ed.onDidContentSizeChange((e) => snapshot(`contentSizeChange (Δh=${e.contentHeightChanged ? "y" : "n"})`)),
    ed.onDidLayoutChange(() => snapshot("layoutChange")),
    ed.onDidScrollChange((e) => snapshot(`scrollChange top=${e.scrollTop}`)),
    ed.onDidChangeHiddenAreas?.(() => snapshot("hiddenAreasChange")) ?? { dispose() {} },
  ];
  return disposables;
}

/** What every editor in the diff view is set up with, one-sided or two. */
function editorOptions(): editor.IEditorConstructionOptions {
  return {
    readOnly: true,
    // Marks Monaco's hidden input textarea `readonly`, so typing never
    // reaches the editor. Its EditContext input has no such switch.
    domReadOnly: true,
    contextmenu: false,
    editContext: editContextOverride(),
    lineNumbers: "on",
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
    // Disable Monaco's internal vertical scroll so the host page handles it.
    // Host height is sized to content, so there is nothing to scroll inside
    // the editor — but Monaco still captures wheel events by default.
    scrollbar: {
      vertical: "hidden",
      alwaysConsumeMouseWheel: false,
      handleMouseWheel: false,
    },
    showFoldingControls: "always",
  };
}

/**
 * Wrapping breaks hideUnchangedRegions in side-by-side (wrapped lines
 * mis-align across panes, so Monaco can't safely collapse runs of unchanged
 * code). Wrap only when rendering inline.
 */
function layoutOptions(viewMode: MonacoDiffMode): editor.IDiffEditorOptions {
  return {
    renderSideBySide: viewMode === "side-by-side",
    diffWordWrap: viewMode === "side-by-side" ? "off" : "inherit",
  };
}

function mountDiffEditor(
  monaco: Monaco,
  host: HTMLElement,
  original: string,
  modified: string,
  language: string,
  viewMode: MonacoDiffMode,
): DiffSurface {
  const originalModel = monaco.editor.createModel(original, language);
  const modifiedModel = monaco.editor.createModel(modified, language);
  const diffEditor = monaco.editor.createDiffEditor(host, {
    ...editorOptions(),
    ...layoutOptions(viewMode),
    originalEditable: false,
    renderIndicators: false,
    renderMarginRevertIcon: false,
    diffAlgorithm: "advanced",
    // Without these, Monaco silently bails on large diffs (default
    // maxComputationTime is 5s, maxFileSize is 50MB) and falls back to
    // "no diff" — which leaves hideUnchangedRegions with nothing to
    // collapse, so a 16k-line file with 18 changes renders in full.
    // 0 disables each limit. Trade-off: a pathological diff can block
    // the renderer thread; acceptable for now.
    maxComputationTime: 0,
    maxFileSize: 0,
    hideUnchangedRegions: {
      enabled: true,
      minimumLineCount: 3,
      contextLineCount: 3,
      revealLineCount: 20,
    },
  });
  diffEditor.setModel({ original: originalModel, modified: modifiedModel });
  return {
    original: diffEditor.getOriginalEditor(),
    modified: diffEditor.getModifiedEditor(),
    diffEditor,
    dispose() {
      // The editor first: Monaco reports a model disposed under a live diff
      // editor as a bug.
      diffEditor.dispose();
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
function mountOneSidedEditor(
  monaco: Monaco,
  host: HTMLElement,
  side: "original" | "modified",
  text: string,
  language: string,
): DiffSurface {
  const model = monaco.editor.createModel(text, language);
  const oneSided = monaco.editor.create(host, {
    ...editorOptions(),
    model,
    // What a diff editor sets on each of its sides whatever it is given
    // (`diffEditorEditors.js`, `_adjustOptionsForSubEditor`). Without them a
    // one-sided file would grow fold arrows, CodeLens and sticky scroll that
    // no other file in the view has.
    folding: false,
    codeLens: false,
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
 */
function showText(side: editor.ICodeEditor | null, text: string | null): void {
  const model = side?.getModel();
  if (!model || text == null) return;
  const edit = changedLinesEdit(model.getLinesContent(), text);
  if (edit) model.applyEdits([edit]);
}

export function MonacoDiffBody({ file, content, viewMode }: MonacoDiffBodyProps) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const surfaceRef = useRef<DiffSurface | null>(null);
  const original = content.status === "ready" ? content.original : null;
  const modified = content.status === "ready" ? content.modified : null;
  const renderable = isRenderable(file.status, original, modified);
  const surfaceKind = surfaceKindFor(file.status);

  // Monaco loads asynchronously, so the editors mount with whatever the props
  // are by then, not what they were when the mount started.
  const latestRef = useRef({ original, modified, viewMode });
  useEffect(() => {
    latestRef.current = { original, modified, viewMode };
  });

  // Mount the editors once per file.
  useEffect(() => {
    if (!renderable) return;
    let disposed = false;
    let mounted: DiffSurface | null = null;
    const disposables: { dispose(): void }[] = [];
    loadMonaco().then((monaco) => {
      if (disposed || !hostRef.current) return;
      const host = hostRef.current;
      // Renderable, so each side this kind of file draws has text.
      const { original, modified } = latestRef.current;
      const language = pathToLanguageId(file.path);
      const surface = surfaceKind === "diff"
        ? mountDiffEditor(monaco, host, original!, modified!, language, latestRef.current.viewMode)
        : surfaceKind === "modified-only"
          ? mountOneSidedEditor(monaco, host, "modified", modified!, language)
          : mountOneSidedEditor(monaco, host, "original", original!, language);
      mounted = surface;
      surfaceRef.current = surface;
      const editors = [surface.original, surface.modified].filter((side) => side !== null);

      // Typing, pasting or deleting in a read-only editor pops up "Cannot edit
      // in read-only editor". No option turns that off (`readOnlyMessage` only
      // changes the text), so drop the contribution that shows it.
      for (const side of editors) {
        side.getContribution("editor.contrib.readOnlyMessageController")?.dispose();
      }

      // The host is as tall as the text, so the page scrolls, not the editor.
      const fitHostToContent = () => {
        host.style.height = `${Math.max(...editors.map((side) => side.getContentHeight()))}px`;
      };
      for (const side of editors) {
        disposables.push(side.onDidContentSizeChange(fitHostToContent));
      }
      fitHostToContent();

      if (debugEnabled()) {
        if (surface.original) disposables.push(...attachProbe(file.path, "original", surface.original));
        if (surface.modified) disposables.push(...attachProbe(file.path, "modified", surface.modified));
        // eslint-disable-next-line no-console
        console.log(`[monaco:${file.path}] ready — ${surfaceKind}, viewMode=${latestRef.current.viewMode}`);
      }
    });

    return () => {
      disposed = true;
      disposables.forEach((d) => d.dispose());
      mounted?.dispose();
      surfaceRef.current = null;
    };
  }, [file.path, renderable, surfaceKind]);

  // The diff data is fetched again every few seconds and arrives as new
  // objects each time. Only a side whose text really changed touches its
  // model, so a refresh with nothing new leaves the editors exactly as they are.
  useEffect(() => {
    const surface = surfaceRef.current;
    if (!surface) return;
    showText(surface.original, original);
    showText(surface.modified, modified);
  }, [original, modified]);

  // Toggle view mode without remounting. A one-sided file has no second side
  // to put beside the first, so the toggle changes nothing for it.
  useEffect(() => {
    surfaceRef.current?.diffEditor?.updateOptions(layoutOptions(viewMode));
  }, [viewMode]);

  if (content.status === "loading") {
    return <div className="px-4 py-3 text-sm text-text-secondary">Loading file…</div>;
  }
  if (!renderable) {
    return (
      <div className="px-4 py-3 text-sm text-text-secondary">
        Content not available — file is binary or exceeds 5 MB.
      </div>
    );
  }

  return <div ref={hostRef} className="w-full" />;
}
