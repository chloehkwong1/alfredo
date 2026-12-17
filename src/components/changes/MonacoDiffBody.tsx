import { useEffect, useMemo, useRef, useState } from "react";
import type { editor } from "monaco-editor";
import type { Annotation, DiffFile, DiffSide, PrComment } from "../../types";
import type { DiffContent } from "../../hooks/useDiffContent";
import { loadMonaco } from "../../services/monaco/loader";
import { isRenderable, surfaceKindFor } from "../../services/monaco/decorations";
import {
  mountDiffEditor,
  mountOneSidedEditor,
  showText,
  unchangedRegionOptions,
  viewModeOptions,
} from "../../services/monaco/diffSurface";
import type { DiffSurface, MonacoDiffMode } from "../../services/monaco/diffSurface";
import { buildHunkLineIndex } from "../../services/monaco/hunkLines";
import { pathToLanguageId } from "../../services/monaco/languages";
import type { DiffLayout } from "../../services/monaco/renderer";
import { groupAtRow, placeLineItems } from "../../services/monaco/zonePlacement";
import { annotationZone, AnnotationZones } from "./monaco/AnnotationZones";
import { threadZone, ThreadZones } from "./monaco/ThreadZones";
import { useCommentGutter } from "./monaco/useCommentGutter";
import { useLineZones } from "./monaco/useLineZones";
import { useSearchHighlights } from "./monaco/useSearchHighlights";
import { useZoneReveal } from "./monaco/useZoneReveal";

/** Moves the view to the next or the previous change in the file. */
export type ChangeNavigator = (dir: "next" | "previous") => void;

export interface MonacoDiffBodyProps {
  file: DiffFile;
  /** The file's full text on each side (`null` where there is none to draw),
   *  or why there is none yet. */
  content: DiffContent;
  viewMode: MonacoDiffMode;
  /** "fill": the editor is as tall as the element around it and scrolls
   *  itself. "stacked": it is as tall as its text and the page scrolls. */
  layout: DiffLayout;
  /** Show the unchanged lines too, not just the changes and their context. */
  showFullFile: boolean;
  /** Holds the way to step through this file's changes while its diff is
   *  drawn, `null` otherwise. An added or deleted file has none to step through. */
  changeNavRef?: React.MutableRefObject<ChangeNavigator | null>;
  /** The file's saved comments, keyed `${side}:${lineNumber}`. */
  annotationsByLine: Map<string, Annotation[]>;
  /** Start a comment on a line, or put away the one being written on it. */
  onAddAnnotation: (filePath: string, lineNumber: number, side: DiffSide) => void;
  onDeleteAnnotation: (annotationId: string) => void;
  onEditAnnotation: (annotationId: string, newText: string) => void;
  /** The file's PR review comments, keyed `${side}:${lineNumber}`. Empty
   *  while PR comments are hidden. */
  prCommentsByLine: Map<string, PrComment[]>;
  /** The lines whose threads are open, each by its row number: its new-side
   *  number where it has one, else its old one. */
  expandedCommentLines: Set<number>;
  toggleCommentLine: (lineNumber: number) => void;
  /** The row number of the thread the reader jumped to: it is brought into
   *  view once it is open. */
  highlightCommentLine?: number | null;
  onSendToClaude?: (comment: PrComment) => void;
  /** The repo root, not the worktree's checkout: with `prNumber`, what a
   *  reply to a thread or a resolve needs. */
  repoRoot: string;
  prNumber?: number;
  /** What is in the search bar, as it is typed: its matches in this file are
   *  highlighted. */
  searchQuery?: string;
  /** The match the reader is on when it is in this file, by hunk and line:
   *  it is highlighted more strongly and brought into view. */
  activeSearchMatch?: { hunkIndex: number; lineIndex: number } | null;
  /** Holds the active match that has been brought into view. The card owns
   *  it, so that it outlives these editors (`useSearchHighlights`). */
  answeredSearchMatch: React.MutableRefObject<string | null>;
}

// What ends a line in a Monaco model.
const LINE_BREAK = /\r\n|\r|\n/;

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

export function MonacoDiffBody({
  file,
  content,
  viewMode,
  layout,
  showFullFile,
  changeNavRef,
  annotationsByLine,
  onAddAnnotation,
  onDeleteAnnotation,
  onEditAnnotation,
  prCommentsByLine,
  expandedCommentLines,
  toggleCommentLine,
  highlightCommentLine = null,
  onSendToClaude,
  repoRoot,
  prNumber,
  searchQuery = "",
  activeSearchMatch = null,
  answeredSearchMatch,
}: MonacoDiffBodyProps) {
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
  const latestRef = useRef({ original, modified, viewMode, showFullFile });
  useEffect(() => {
    latestRef.current = { original, modified, viewMode, showFullFile };
  });

  // Mount the editors once per file and layout.
  useEffect(() => {
    if (!renderable) return;
    let disposed = false;
    let mounted: DiffSurface | null = null;
    const disposables: { dispose(): void }[] = [];
    loadMonaco().then((monaco) => {
      if (disposed || !hostRef.current) return;
      const host = hostRef.current;
      // Renderable, so each side this kind of file draws has text.
      const { original, modified, viewMode, showFullFile } = latestRef.current;
      const language = pathToLanguageId(file.path);
      const created = surfaceKind === "diff"
        ? mountDiffEditor(monaco, host, original!, modified!, language, { viewMode, layout, showFullFile })
        : surfaceKind === "modified-only"
          ? mountOneSidedEditor(monaco, host, "modified", modified!, language, layout)
          : mountOneSidedEditor(monaco, host, "original", original!, language, layout);
      mounted = created;
      const editors = [created.original, created.modified].filter((side) => side !== null);

      // Typing, pasting or deleting in a read-only editor pops up "Cannot edit
      // in read-only editor". No option turns that off (`readOnlyMessage` only
      // changes the text), so drop the contribution that shows it.
      for (const side of editors) {
        side.getContribution("editor.contrib.readOnlyMessageController")?.dispose();
      }

      if (layout === "stacked") {
        // The host is as tall as the text, so the page scrolls, not the editor.
        const fitHostToContent = () => {
          host.style.height = `${Math.max(...editors.map((side) => side.getContentHeight()))}px`;
        };
        for (const side of editors) {
          disposables.push(side.onDidContentSizeChange(fitHostToContent));
        }
        fitHostToContent();
      } else {
        // The host is as tall as the element around it. A height left on it
        // by the stacked layout would hold it at the text's height instead.
        host.style.height = "";
      }

      if (debugEnabled()) {
        if (created.original) disposables.push(...attachProbe(file.path, "original", created.original));
        if (created.modified) disposables.push(...attachProbe(file.path, "modified", created.modified));
        // eslint-disable-next-line no-console
        console.log(`[monaco:${file.path}] ready — ${surfaceKind}, viewMode=${viewMode}, layout=${layout}`);
      }
      setSurface(created);
    });

    return () => {
      disposed = true;
      disposables.forEach((d) => d.dispose());
      mounted?.dispose();
      setSurface(null);
    };
  }, [file.path, renderable, surfaceKind, layout]);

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
    surface?.diffEditor?.updateOptions(viewModeOptions(viewMode));
  }, [surface, viewMode]);

  // "Show full file" and back, without remounting. A one-sided file is
  // always shown whole.
  useEffect(() => {
    surface?.diffEditor?.updateOptions(unchangedRegionOptions(showFullFile));
  }, [surface, showFullFile]);

  // Next / previous change. Monaco moves the cursor to the change's first
  // line on the modified side and scrolls it to the middle of the editor,
  // going round from the last change to the first.
  useEffect(() => {
    const diffEditor = surface?.diffEditor;
    if (!changeNavRef || !diffEditor) return;
    changeNavRef.current = (dir) => diffEditor.goToDiff(dir);
    return () => {
      changeNavRef.current = null;
    };
  }, [surface, changeNavRef]);

  const hunkLines = useMemo(() => buildHunkLineIndex(file), [file]);
  useCommentGutter(surface, { filePath: file.path, hunkLines, viewMode, onAddAnnotation });

  // Saved comments and PR threads, each line's in zones under the line: its
  // threads first, then its comments. What is on a line its side no longer
  // has is not drawn.
  const lineCounts = useMemo(() => ({
    original: original?.split(LINE_BREAK).length ?? 0,
    modified: modified?.split(LINE_BREAK).length ?? 0,
  }), [original, modified]);
  const annotationGroups = useMemo(
    () => placeLineItems(annotationsByLine, hunkLines, surfaceKind, viewMode, lineCounts),
    [annotationsByLine, hunkLines, surfaceKind, viewMode, lineCounts],
  );
  const threadGroups = useMemo(
    () => placeLineItems(prCommentsByLine, hunkLines, surfaceKind, viewMode, lineCounts),
    [prCommentsByLine, hunkLines, surfaceKind, viewMode, lineCounts],
  );
  const lineZones = useMemo(
    () => [...threadGroups.map(threadZone), ...annotationGroups.map(annotationZone)],
    [threadGroups, annotationGroups],
  );
  const zoneNodes = useLineZones(surface, lineZones);
  const linesWithThreads = useMemo(() => new Set(threadGroups.map((group) => group.key)), [threadGroups]);

  // A jump to a PR thread. The card opens the thread; once it is open, its
  // zone is brought into view.
  const jumpGroup = highlightCommentLine !== null && expandedCommentLines.has(highlightCommentLine)
    ? groupAtRow(threadGroups, hunkLines, highlightCommentLine)
    : null;
  const jumpZone = jumpGroup && threadZone(jumpGroup);
  useZoneReveal(surface, layout, highlightCommentLine, jumpZone, jumpZone ? zoneNodes.get(jumpZone.key) : undefined);

  useSearchHighlights(surface, {
    file,
    hunkLines,
    surfaceKind,
    viewMode,
    layout,
    searchQuery,
    activeSearchMatch,
    answeredSearchMatch,
  });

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

  return (
    <>
      <div ref={hostRef} className={layout === "fill" ? "w-full h-full overflow-hidden" : "w-full"} />
      <ThreadZones
        groups={threadGroups}
        zoneNodes={zoneNodes}
        hunkLines={hunkLines}
        expandedCommentLines={expandedCommentLines}
        toggleCommentLine={toggleCommentLine}
        onSendToClaude={onSendToClaude}
        repoRoot={repoRoot}
        prNumber={prNumber}
      />
      <AnnotationZones
        groups={annotationGroups}
        zoneNodes={zoneNodes}
        linesWithThreads={linesWithThreads}
        onDeleteAnnotation={onDeleteAnnotation}
        onEditAnnotation={onEditAnnotation}
      />
    </>
  );
}
