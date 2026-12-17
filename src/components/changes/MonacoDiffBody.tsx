import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { editor } from "monaco-editor";
import type { Annotation, DiffFile, DiffSide, PrComment } from "../../types";
import type { DiffContent } from "../../hooks/useDiffContent";
import type { ActiveSearchMatchInFile } from "../../hooks/useDiffSearch";
import { loadMonaco } from "../../services/monaco/loader";
import { isRenderable, surfaceKindFor } from "../../services/monaco/decorations";
import {
  afterFirstDiff,
  mountDiffEditor,
  mountOneSidedEditor,
  showText,
  unchangedRegionOptions,
  viewModeOptions,
} from "../../services/monaco/diffSurface";
import type { DiffSurface, MonacoDiffMode } from "../../services/monaco/diffSurface";
import { buildHunkLineIndex } from "../../services/monaco/hunkLines";
import { pathToLanguageId } from "../../services/monaco/languages";
import { PAGE_OF_CARDS } from "../../services/monaco/renderer";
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
  activeSearchMatch?: ActiveSearchMatchInFile | null;
  /** Holds the active match that has been brought into view. The card owns
   *  it, so that it outlives these editors (`useSearchHighlights`). */
  answeredSearchMatch: React.MutableRefObject<string | null>;
  /** The stacked layout: how tall the card kept this place while it had no
   *  editors, in pixels. The place stays that tall until the editors' own
   *  height is known, so the cards under it do not move twice. */
  reservedHeight?: number;
  /** The stacked layout: told how tall what is drawn here is, in pixels, each
   *  time that is worked out. */
  onHeightChange?: (height: number) => void;
}

// What ends a line in a Monaco model.
const LINE_BREAK = /\r\n|\r|\n/;

/** Whether all of an element is above what the page of cards shows. */
function isAbovePageView(element: HTMLElement, page: HTMLElement): boolean {
  return element.getBoundingClientRect().bottom <= page.getBoundingClientRect().top + page.clientTop;
}

/**
 * Makes an element of a page of cards `height` pixels tall. When all of it is
 * above what the page shows, the page scrolls by as much as the element grew
 * or shrank, so that what the reader is looking at stays where it is. The
 * app's webview (WebKit) does not do that itself. A browser that does
 * (Chrome) has done so by the time the element's place is read again, and is
 * left nothing to add.
 *
 * `page` is what scrolls the cards, `null` when nothing does.
 */
function resizeInPage(element: HTMLElement, page: HTMLElement | null, height: number): void {
  const next = `${height}px`;
  if (element.style.height === next) return;
  if (!page || !isAbovePageView(element, page)) {
    element.style.height = next;
    return;
  }
  const bottomBefore = element.getBoundingClientRect().bottom;
  element.style.height = next;
  const moved = Math.round(element.getBoundingClientRect().bottom - bottomBefore);
  if (moved !== 0) page.scrollTop += moved;
}

/**
 * Keeps an element of a page of cards as tall as `measure` says, each time
 * `fit` is asked for, and tells `onFit` the height once the element has it.
 *
 * A new height for an element above what the page shows scrolls the page to
 * keep that in place (`resizeInPage`), and in WebKit scrolling the page from
 * here ends a smooth scroll that is under way short of where it was going.
 * So such a fit is put off, a frame at a time, until the page is where it
 * was a frame before. A fit that is put off takes the height there is when
 * its frame comes. `stop` drops one that is still put off.
 */
function fitterInPage(
  element: HTMLElement,
  page: HTMLElement | null,
  measure: () => number,
  onFit: (height: number) => void,
): { fit(): void; stop(): void } {
  // Where the page was when the fit was last put off, and the frame it is
  // put off to.
  let pageSeenAt: number | null = null;
  let putOff = 0;
  const fitNow = () => {
    putOff = 0;
    const height = measure();
    if (page && element.style.height !== `${height}px`) {
      const pageAt = page.scrollTop;
      if (pageSeenAt === null ? isAbovePageView(element, page) : pageSeenAt !== pageAt) {
        pageSeenAt = pageAt;
        putOff = requestAnimationFrame(fitNow);
        return;
      }
    }
    pageSeenAt = null;
    resizeInPage(element, page, height);
    onFit(height);
  };
  return {
    fit() {
      if (putOff === 0) fitNow();
    },
    stop() {
      cancelAnimationFrame(putOff);
      putOff = 0;
    },
  };
}

/**
 * What stands in for a file that cannot be drawn. In the stacked layout it
 * takes over a place the card kept `reservedHeight` tall, and comes down to
 * its own height the way the editors come to theirs (`fitterInPage`): without
 * moving what the reader is looking at, and not while the page is moving.
 */
function ContentUnavailable({ reservedHeight, onHeightChange }: Pick<MonacoDiffBodyProps, "reservedHeight" | "onHeightChange">) {
  const noticeRef = useRef<HTMLDivElement | null>(null);
  // Whether it has come down to its own height: it takes over a place once.
  const fitted = useRef(false);
  useLayoutEffect(() => {
    const notice = noticeRef.current;
    if (!notice || reservedHeight === undefined || fitted.current) return;
    // Its own height first, without the one that holds the place (a fit
    // that was put off and dropped has left that on it).
    notice.style.height = "";
    const ownHeight = notice.offsetHeight;
    notice.style.height = `${reservedHeight}px`;
    const fitter = fitterInPage(notice, notice.closest<HTMLElement>(PAGE_OF_CARDS), () => ownHeight, (height) => {
      fitted.current = true;
      // As tall as its text from here on, should that come to wrap differently.
      notice.style.height = "";
      onHeightChange?.(height);
    });
    fitter.fit();
    return () => fitter.stop();
  }, [reservedHeight, onHeightChange]);

  return (
    <div ref={noticeRef} className="px-4 py-3 text-sm text-text-secondary">
      Content not available — file is binary or exceeds 5 MB.
    </div>
  );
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
  reservedHeight,
  onHeightChange,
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
  const latestRef = useRef({ original, modified, viewMode, showFullFile, onHeightChange });
  useEffect(() => {
    latestRef.current = { original, modified, viewMode, showFullFile, onHeightChange };
  });

  // The stacked layout: the editors' element starts as tall as the place the
  // card kept for them, before it is first drawn, and stays so until their
  // own height is known (below). Once it has a height that height is the
  // editors' business.
  useLayoutEffect(() => {
    const host = hostRef.current;
    if (!host || layout !== "stacked" || reservedHeight === undefined || host.style.height !== "") return;
    host.style.height = `${reservedHeight}px`;
  }, [renderable, layout, reservedHeight]);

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
        const page = host.closest<HTMLElement>(PAGE_OF_CARDS);
        const fitter = fitterInPage(
          host,
          page,
          () => Math.max(...editors.map((side) => side.getContentHeight())),
          (height) => latestRef.current.onHeightChange?.(height),
        );
        // Not before Monaco has worked out the diff and folded the unchanged
        // lines away, which it does a moment after it is given the text.
        // Until then the text is the whole file: as tall as that, the host
        // would push every card under it out of range and let them back in a
        // moment later, each to mount its editors again, and Monaco would lay
        // out every line of the file at once. On the next frame, as the folds
        // are not in yet when Monaco says the diff is.
        let fits = false;
        let frame = 0;
        const startFitting = () => {
          fits = true;
          fitter.fit();
        };
        for (const side of editors) {
          disposables.push(side.onDidContentSizeChange(() => {
            if (fits) fitter.fit();
          }));
        }
        const stopWaiting = afterFirstDiff(created, () => {
          if (created.diffEditor) frame = requestAnimationFrame(startFitting);
          else startFitting();
        });
        disposables.push({
          dispose() {
            stopWaiting();
            cancelAnimationFrame(frame);
            fitter.stop();
          },
        });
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

  const reservedInPage = layout === "stacked" ? reservedHeight : undefined;
  if (content.status === "loading") {
    return (
      <div className="px-4 py-3 text-sm text-text-secondary" style={{ minHeight: reservedInPage }}>
        Loading file…
      </div>
    );
  }
  if (!renderable) {
    return <ContentUnavailable reservedHeight={reservedInPage} onHeightChange={onHeightChange} />;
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
