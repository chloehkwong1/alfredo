import { useEffect, useRef, useState } from "react";
import type { editor } from "monaco-editor";
import type { DiffFile } from "../../types";
import type { DiffContent } from "../../hooks/useDiffContent";
import { loadMonaco } from "../../services/monaco/loader";
import { isRenderable, surfaceKindFor } from "../../services/monaco/decorations";
import {
  layoutOptions,
  mountDiffEditor,
  mountOneSidedEditor,
  showText,
} from "../../services/monaco/diffSurface";
import type { DiffSurface, MonacoDiffMode } from "../../services/monaco/diffSurface";
import { pathToLanguageId } from "../../services/monaco/languages";

export interface MonacoDiffBodyProps {
  file: DiffFile;
  /** The file's full text on each side (`null` where there is none to draw),
   *  or why there is none yet. */
  content: DiffContent;
  viewMode: MonacoDiffMode;
}

function debugEnabled(): boolean {
  return typeof window !== "undefined"
    && window.localStorage.getItem("alfredo:monaco-debug") === "1";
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

export function MonacoDiffBody({ file, content, viewMode }: MonacoDiffBodyProps) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  // The mounted editors: `null` until Monaco has loaded, and again once they
  // are disposed. Held in state so that an effect working on them runs again
  // when they are created or replaced. In the one pass that replaces them,
  // such an effect can still be handed the disposed ones; a disposed editor
  // has no model and ignores what is asked of it.
  const [surface, setSurface] = useState<DiffSurface | null>(null);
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
      const created = surfaceKind === "diff"
        ? mountDiffEditor(monaco, host, original!, modified!, language, latestRef.current.viewMode)
        : surfaceKind === "modified-only"
          ? mountOneSidedEditor(monaco, host, "modified", modified!, language)
          : mountOneSidedEditor(monaco, host, "original", original!, language);
      mounted = created;
      const editors = [created.original, created.modified].filter((side) => side !== null);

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
        if (created.original) disposables.push(...attachProbe(file.path, "original", created.original));
        if (created.modified) disposables.push(...attachProbe(file.path, "modified", created.modified));
        // eslint-disable-next-line no-console
        console.log(`[monaco:${file.path}] ready — ${surfaceKind}, viewMode=${latestRef.current.viewMode}`);
      }
      setSurface(created);
    });

    return () => {
      disposed = true;
      disposables.forEach((d) => d.dispose());
      mounted?.dispose();
      setSurface(null);
    };
  }, [file.path, renderable, surfaceKind]);

  // The diff data is fetched again every few seconds and arrives as new
  // objects each time. Only a side whose text really changed touches its
  // model, so a refresh with nothing new leaves the editors exactly as they are.
  useEffect(() => {
    if (!surface) return;
    showText(surface.original, original);
    showText(surface.modified, modified);
  }, [surface, original, modified]);

  // Toggle view mode without remounting. A one-sided file has no second side
  // to put beside the first, so the toggle changes nothing for it.
  useEffect(() => {
    surface?.diffEditor?.updateOptions(layoutOptions(viewMode));
  }, [surface, viewMode]);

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
