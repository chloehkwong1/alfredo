import { useEffect, useRef } from "react";
import type { editor } from "monaco-editor";
import type { DiffFile, DiffViewMode } from "../../types";
import { loadMonaco } from "../../services/monaco/loader";
import { diffToTexts } from "../../services/monaco/decorations";
import { pathToLanguageId } from "../../services/monaco/languages";

export type MonacoDiffMode = Extract<DiffViewMode, "inline" | "side-by-side">;

export interface MonacoDiffBodyProps {
  file: DiffFile;
  viewMode: MonacoDiffMode;
}

function hasRenderableContent(file: DiffFile): boolean {
  // Added → originalContent legitimately null; deleted → modifiedContent null.
  // Only fall back when the side we'd actually show is missing.
  if (file.status === "added") return file.modifiedContent != null;
  if (file.status === "deleted") return file.originalContent != null;
  return file.originalContent != null || file.modifiedContent != null;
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

export function MonacoDiffBody({ file, viewMode }: MonacoDiffBodyProps) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const editorRef = useRef<editor.IStandaloneDiffEditor | null>(null);
  const renderable = hasRenderableContent(file);

  // Mount the editor exactly once.
  useEffect(() => {
    if (!renderable) return;
    let disposed = false;
    const disposables: { dispose(): void }[] = [];
    loadMonaco().then((monaco) => {
      if (disposed || !hostRef.current) return;
      const host = hostRef.current;
      const { original, modified } = diffToTexts(file);
      const language = pathToLanguageId(file.path);
      const originalModel = monaco.editor.createModel(original, language);
      const modifiedModel = monaco.editor.createModel(modified, language);

      const instance = monaco.editor.createDiffEditor(host, {
        readOnly: true,
        originalEditable: false,
        // Marks Monaco's hidden input textarea `readonly`, so typing never
        // reaches the editor. Its EditContext input has no such switch.
        domReadOnly: true,
        contextmenu: false,
        editContext: editContextOverride(),
        renderSideBySide: viewMode === "side-by-side",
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
        // Wrapping breaks hideUnchangedRegions in side-by-side (wrapped lines
        // mis-align across panes, so Monaco can't safely collapse runs of
        // unchanged code). Wrap only when rendering inline.
        diffWordWrap: viewMode === "side-by-side" ? "off" : "inherit",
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
        // Host height is sized to content below, so there is nothing to scroll
        // inside the editor — but Monaco still captures wheel events by default.
        scrollbar: {
          vertical: "hidden",
          alwaysConsumeMouseWheel: false,
          handleMouseWheel: false,
        },
        hideUnchangedRegions: {
          enabled: true,
          minimumLineCount: 3,
          contextLineCount: 3,
          revealLineCount: 20,
        },
        showFoldingControls: "always",
      });
      instance.setModel({ original: originalModel, modified: modifiedModel });
      editorRef.current = instance;

      // Typing, pasting or deleting in a read-only editor pops up "Cannot edit
      // in read-only editor". No option turns that off (`readOnlyMessage` only
      // changes the text), so drop the contribution that shows it.
      for (const side of [instance.getOriginalEditor(), instance.getModifiedEditor()]) {
        side.getContribution("editor.contrib.readOnlyMessageController")?.dispose();
      }

      const updateHeight = () => {
        const oh = instance.getOriginalEditor().getContentHeight();
        const mh = instance.getModifiedEditor().getContentHeight();
        host.style.height = `${Math.max(oh, mh)}px`;
      };
      disposables.push(instance.getOriginalEditor().onDidContentSizeChange(updateHeight));
      disposables.push(instance.getModifiedEditor().onDidContentSizeChange(updateHeight));
      updateHeight();

      if (debugEnabled()) {
        disposables.push(...attachProbe(file.path, "original", instance.getOriginalEditor()));
        disposables.push(...attachProbe(file.path, "modified", instance.getModifiedEditor()));
        // eslint-disable-next-line no-console
        console.log(`[monaco:${file.path}] ready — viewMode=${viewMode}`);
      }
    });

    return () => {
      disposed = true;
      disposables.forEach((d) => d.dispose());
      const inst = editorRef.current;
      if (!inst) return;
      inst.getModel()?.original.dispose();
      inst.getModel()?.modified.dispose();
      inst.dispose();
      editorRef.current = null;
    };
  }, [file.path, renderable]);

  // Re-render when file content changes (e.g. after a new commit).
  useEffect(() => {
    const inst = editorRef.current;
    if (!inst) return;
    const { original, modified } = diffToTexts(file);
    inst.getModel()?.original.setValue(original);
    inst.getModel()?.modified.setValue(modified);
  }, [file]);

  // Toggle view mode without remounting. diffWordWrap flips with it for the
  // same alignment reason as the initial mount config.
  useEffect(() => {
    editorRef.current?.updateOptions({
      renderSideBySide: viewMode === "side-by-side",
      diffWordWrap: viewMode === "side-by-side" ? "off" : "inherit",
    });
  }, [viewMode]);

  if (!renderable) {
    return (
      <div className="px-4 py-3 text-sm text-text-secondary">
        Content not available — file is binary or exceeds 1 MB.
      </div>
    );
  }

  return <div ref={hostRef} className="w-full" />;
}
