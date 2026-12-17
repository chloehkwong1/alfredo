import React, { forwardRef, memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { DiffFileHeader } from "./DiffFileHeader";
import { useContextExpansion } from "./useContextExpansion";
import { useThemeMode } from "../../hooks/useThemeMode";
import { UnifiedDiffBody } from "./UnifiedDiffBody";
import { SplitDiffBody } from "./SplitDiffBody";
import { MonacoDiffBody } from "./MonacoDiffBody";
import type { ChangeNavigator } from "./MonacoDiffBody";
import { useEditorRange } from "./monaco/useEditorRange";
import { estimatedDiffHeight } from "../../services/monaco/decorations";
import { useMonacoDiffEnabled } from "../../services/monaco/renderer";
import type { DiffLayout } from "../../services/monaco/renderer";
import { useDiffContent } from "../../hooks/useDiffContent";
import type { ActiveSearchMatchInFile } from "../../hooks/useDiffSearch";
import { MarkdownView } from "./MarkdownView";
import { AnnotationInput } from "./AnnotationInput";
import { groupPrCommentsByLine } from "./prCommentLookup";
import { useFileViewModeStore } from "../../stores/fileViewModeStore";
import type {
  DiffFile,
  DiffViewMode,
  FileViewMode,
  Annotation,
  PrComment,
} from "../../types";

// Experiment flag: set `alfredo:no-sticky-diff` to "1" to drop sticky positioning
// while debugging WebKit compositing-layer corruption in the diff view.
function isStickyDisabled(): boolean {
  return typeof window !== "undefined"
    && window.localStorage.getItem("alfredo:no-sticky-diff") === "1";
}

// The body of a card that fills the view: it takes the height the header
// leaves, and scrolls what does not fit in it.
const FILLED_BODY_CLASS = "bg-bg-primary flex-1 min-h-0 overflow-auto";

function isMarkdownPath(path: string): boolean {
  return /\.(md|markdown|mdx)$/i.test(path);
}

interface DiffFileCardProps {
  file: DiffFile;
  expanded: boolean;
  onToggleExpanded: (path: string) => void;
  viewMode: DiffViewMode;
  /** "fill": the only card in the view. Drawn by Monaco, it is as tall as the
   *  view and its body scrolls. "stacked": one card of several on a page that
   *  scrolls. */
  layout: DiffLayout;
  /** Told the way to step through this file's changes once Monaco draws its
   *  diff, and `null` when it no longer does. */
  onChangeNavigator?: (navigator: ChangeNavigator | null) => void;
  annotations: Annotation[];
  activeAnnotationLine: { filePath: string; lineNumber: number; side: import("../../types").DiffSide } | null;
  onAddAnnotation: (filePath: string, lineNumber: number, side: import("../../types").DiffSide) => void;
  onSubmitAnnotation: (
    filePath: string,
    lineNumber: number,
    side: import("../../types").DiffSide,
    text: string
  ) => void;
  onSubmitReviewComment?: (
    filePath: string,
    lineNumber: number,
    side: import("../../types").DiffSide,
    text: string
  ) => void;
  onDeleteAnnotation: (annotationId: string) => void;
  onEditAnnotation: (annotationId: string, newText: string) => void;
  prComments: PrComment[];
  repoPath: string;
  /** Repo root (not the worktree checkout) — comment-thread reply/resolve
   *  resolve per-repo config (GitHub token) keyed by this path. */
  repoRoot: string;
  commitHash?: string;
  searchQuery?: string;
  activeSearchMatch?: ActiveSearchMatchInFile | null;
  onDiscardFile?: (path: string, status: string) => void;
  /** Shows a file on its own: offered on a file too long to draw among many. */
  onOpenFile?: (path: string) => void;
  autoExpandAll?: boolean;
  /** When set, auto-expand the PR comment thread on this line and scroll to it. */
  highlightCommentLine?: number | null;
  onSendToClaude?: (comment: PrComment) => void;
  /** PR number — when set (alongside repoPath), thread comment replies and
   *  resolve/unresolve become available. Omitted entirely when there's no PR. */
  prNumber?: number;
}


/**
 * Wraps the legacy Unified/Split renderers and owns the useContextExpansion
 * hook so its line-fetch state machine never runs in the Monaco code path.
 */
interface LegacyDiffBodyProps {
  file: DiffFile;
  viewMode: DiffViewMode;
  repoPath: string;
  repoRoot: string;
  commitHash?: string;
  autoExpandAll?: boolean;
  annotationsByLine: Map<string, Annotation[]>;
  prCommentsByLine: Map<string, PrComment[]>;
  expandedCommentLines: Set<number>;
  toggleCommentLine: (lineNumber: number) => void;
  highlightCommentLine?: number | null;
  highlightLineRef: React.MutableRefObject<HTMLDivElement | null>;
  searchQuery?: string;
  activeSearchMatch?: { hunkIndex: number; lineIndex: number } | null;
  syncSplitScroll: (e: React.UIEvent<HTMLDivElement>) => void;
  onAddAnnotation: (filePath: string, lineNumber: number, side: import("../../types").DiffSide) => void;
  onDeleteAnnotation: (annotationId: string) => void;
  onEditAnnotation: (annotationId: string, newText: string) => void;
  onSendToClaude?: (comment: PrComment) => void;
  prNumber?: number;
}

function LegacyDiffBody({
  file,
  viewMode,
  repoPath,
  repoRoot,
  commitHash,
  autoExpandAll,
  annotationsByLine,
  prCommentsByLine,
  expandedCommentLines,
  toggleCommentLine,
  highlightCommentLine,
  highlightLineRef,
  searchQuery,
  activeSearchMatch,
  syncSplitScroll,
  onAddAnnotation,
  onDeleteAnnotation,
  onEditAnnotation,
  onSendToClaude,
  prNumber,
}: LegacyDiffBodyProps) {
  const { gapInfo, expandedGaps, loadingGaps, handleExpandContext } = useContextExpansion(
    file, repoPath, commitHash, autoExpandAll,
  );
  const themeMode = useThemeMode();

  if (viewMode !== "side-by-side") {
    return (
      <UnifiedDiffBody
        key={themeMode}
        file={file}
        gapInfo={gapInfo}
        expandedGaps={expandedGaps}
        loadingGaps={loadingGaps}
        handleExpandContext={handleExpandContext}
        annotationsByLine={annotationsByLine}
        prCommentsByLine={prCommentsByLine}
        expandedCommentLines={expandedCommentLines}
        toggleCommentLine={toggleCommentLine}
        highlightCommentLine={highlightCommentLine}
        highlightLineRef={highlightLineRef}
        searchQuery={searchQuery}
        activeSearchMatch={activeSearchMatch}
        onAddAnnotation={onAddAnnotation}
        onDeleteAnnotation={onDeleteAnnotation}
        onEditAnnotation={onEditAnnotation}
        onSendToClaude={onSendToClaude}
        repoPath={repoRoot}
        prNumber={prNumber}
      />
    );
  }

  return (
    <SplitDiffBody
      key={themeMode}
      file={file}
      gapInfo={gapInfo}
      expandedGaps={expandedGaps}
      loadingGaps={loadingGaps}
      handleExpandContext={handleExpandContext}
      annotationsByLine={annotationsByLine}
      prCommentsByLine={prCommentsByLine}
      expandedCommentLines={expandedCommentLines}
      toggleCommentLine={toggleCommentLine}
      highlightCommentLine={highlightCommentLine}
      highlightLineRef={highlightLineRef}
      searchQuery={searchQuery}
      activeSearchMatch={activeSearchMatch}
      syncSplitScroll={syncSplitScroll}
      onAddAnnotation={onAddAnnotation}
      onDeleteAnnotation={onDeleteAnnotation}
      onEditAnnotation={onEditAnnotation}
      onSendToClaude={onSendToClaude}
      repoPath={repoRoot}
      prNumber={prNumber}
    />
  );
}

const DiffFileCard = memo(forwardRef<HTMLDivElement, DiffFileCardProps>(
  function DiffFileCard(
    {
      file,
      expanded,
      onToggleExpanded,
      viewMode,
      layout,
      onChangeNavigator,
      annotations,
      activeAnnotationLine,
      onAddAnnotation,
      onSubmitAnnotation,
      onSubmitReviewComment,
      onDeleteAnnotation,
      onEditAnnotation,
      prComments,
      repoPath,
      repoRoot,
      commitHash,
      searchQuery,
      activeSearchMatch,
      onDiscardFile,
      onOpenFile,
      autoExpandAll,
      highlightCommentLine,
      onSendToClaude,
      prNumber,
    },
    ref
  ) {
    const [expandedCommentLines, setExpandedCommentLines] = useState<
      Set<number>
    >(() => new Set());

    const isMarkdown = isMarkdownPath(file.path);
    const supportsRendered = isMarkdown && file.status !== "deleted";
    const monacoEnabled = useMonacoDiffEnabled(layout);
    // The legacy renderer has one layout: the page scrolls, whatever is asked for.
    const fills = layout === "fill" && monacoEnabled;
    // One card of several, drawn by Monaco: it has editors only while it is
    // near what the page shows, so a page of many files holds a few editors.
    const boundsEditors = layout === "stacked" && monacoEnabled;
    const fileViewMode = useFileViewModeStore((s) => s.modes[file.path] ?? "diff");
    const setModeForPath = useFileViewModeStore((s) => s.setMode);
    const setFileViewMode = useCallback(
      (mode: FileViewMode) => setModeForPath(file.path, mode),
      [setModeForPath, file.path],
    );

    // The jump to a thread that the Monaco renderer has answered
    // (`useZoneReveal`). Kept here, not with the editors: a card collapsed
    // and opened again mounts new ones, and they must not scroll to the
    // thread a second time.
    const answeredCommentJump = useRef<number | null>(null);

    // Auto-expand the PR comment thread when highlightCommentLine changes
    const highlightLineRef = useRef<HTMLDivElement | null>(null);
    useEffect(() => {
      if (highlightCommentLine == null) answeredCommentJump.current = null;
      if (highlightCommentLine != null) {
        setExpandedCommentLines((prev) => {
          if (prev.has(highlightCommentLine)) return prev;
          const next = new Set(prev);
          next.add(highlightCommentLine);
          return next;
        });
        // Scroll to the highlighted line after render
        requestAnimationFrame(() => {
          highlightLineRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
        });
      }
    }, [highlightCommentLine]);

    const cardRef = useRef<HTMLDivElement | null>(null);
    const isSyncing = useRef(false);

    const syncSplitScroll = useCallback((e: React.UIEvent<HTMLDivElement>) => {
      if (isSyncing.current) return;
      const target = e.currentTarget;
      const scrollLeft = target.scrollLeft;
      const isLeft = target.classList.contains('split-left-col');
      const oppositeClass = isLeft ? '.split-right-col' : '.split-left-col';
      isSyncing.current = true;
      const body = target.closest('.split-diff-body');
      if (body) {
        body.querySelectorAll<HTMLDivElement>(oppositeClass).forEach(el => {
          el.scrollLeft = scrollLeft;
        });
      }
      requestAnimationFrame(() => { isSyncing.current = false; });
    }, []);

    // When the card draws its diff: from when it first comes near the view,
    // or, where it bounds its editors, only while it is near.
    const wantsDiff = expanded && (!supportsRendered || fileViewMode === "diff");
    const writingComment = activeAnnotationLine?.filePath === file.path;
    const { hasBeenVisible, showsDiff, answeredSearchMatch } = useEditorRange(cardRef, {
      boundsEditors,
      expanded,
      wantsDiff,
      writingComment,
      annotationCount: annotations.length,
      prCommentCount: prComments.length,
      activeSearchMatch,
    });

    // While a card that bounds its editors has none, its diff keeps its
    // place: as tall as it was last drawn, and before it has been drawn about
    // as tall as its hunks make it (`estimatedDiffHeight`). So the page does
    // not move when editors go, and the cards under one that has had none yet
    // are not all in range at once.
    const [drawnDiffHeight, setDrawnDiffHeight] = useState<number | null>(null);
    const reservedDiffHeight = boundsEditors ? drawnDiffHeight ?? estimatedDiffHeight(file) : undefined;

    // Sides over 1 MB are fetched only once the Monaco editor will draw them.
    const diffContent = useDiffContent(file, repoPath, monacoEnabled && showsDiff);

    // Group annotations by side:lineNumber for O(1) lookup
    const annotationsByLine = useMemo(() => {
      const map = new Map<string, Annotation[]>();
      for (const ann of annotations) {
        if (ann.filePath !== file.path) continue;
        const key = `${ann.side}:${ann.lineNumber}`;
        const existing = map.get(key);
        if (existing) {
          existing.push(ann);
        } else {
          map.set(key, [ann]);
        }
      }
      return map;
    }, [annotations, file.path]);

    const prCommentsByLine = useMemo(
      () => groupPrCommentsByLine(prComments, file.path, file.oldPath ?? null),
      [prComments, file.path, file.oldPath],
    );

    function toggleCommentLine(lineNumber: number) {
      setExpandedCommentLines((prev) => {
        const next = new Set(prev);
        if (next.has(lineNumber)) {
          next.delete(lineNumber);
        } else {
          next.add(lineNumber);
        }
        return next;
      });
    }

    // Suggestion source: the commented line's current text (right side only —
    // GitHub applies suggestions to the head branch). content[0] is the diff
    // origin char (+/-/space), not part of the line. Gated on the review path
    // existing (onSubmitReviewComment is undefined when there's no PR): a
    // suggestion fence in a local agent comment has no Apply semantics.
    const suggestionText =
      onSubmitReviewComment && activeAnnotationLine?.filePath === file.path && activeAnnotationLine.side === "new"
        ? file.hunks
            .flatMap((h) => h.lines)
            .find((l) => l.newLineNumber === activeAnnotationLine.lineNumber)
            ?.content.slice(1) ?? null
        : null;

    return (
      <div ref={(node) => {
        // Merge forwarded ref + local cardRef
        cardRef.current = node;
        if (typeof ref === "function") ref(node);
        else if (ref) (ref as React.MutableRefObject<HTMLDivElement | null>).current = node;
      }} className={expanded
        ? (fills ? "flex flex-col flex-1 min-h-0" : "")
        : "border-b border-border-default"}>
        <DiffFileHeader
          file={file}
          expanded={expanded}
          onToggleExpanded={onToggleExpanded}
          repoPath={repoPath}
          onDiscardFile={onDiscardFile}
          fileViewMode={supportsRendered ? fileViewMode : undefined}
          onChangeFileViewMode={supportsRendered ? setFileViewMode : undefined}
        />

        {/* Body — deferred until card has been in/near viewport */}
        {expanded && hasBeenVisible && supportsRendered && fileViewMode === "rendered" && (
          <div className={fills ? FILLED_BODY_CLASS : "bg-bg-primary"}>
            <MarkdownView
              repoPath={repoPath}
              filePath={file.path}
              commitHash={commitHash}
            />
          </div>
        )}
        {boundsEditors && wantsDiff && !showsDiff && (
          <div className="bg-bg-primary" style={{ height: reservedDiffHeight }} />
        )}
        {showsDiff && (
          <div className={fills ? FILLED_BODY_CLASS : "bg-bg-primary overflow-x-auto"}>
            {monacoEnabled ? (
              <MonacoDiffBody
                file={file}
                content={diffContent}
                viewMode={viewMode === "side-by-side" ? "side-by-side" : "inline"}
                layout={layout}
                showFullFile={autoExpandAll === true}
                onChangeNavigator={onChangeNavigator}
                annotationsByLine={annotationsByLine}
                onAddAnnotation={onAddAnnotation}
                onDeleteAnnotation={onDeleteAnnotation}
                onEditAnnotation={onEditAnnotation}
                prCommentsByLine={prCommentsByLine}
                expandedCommentLines={expandedCommentLines}
                toggleCommentLine={toggleCommentLine}
                highlightCommentLine={highlightCommentLine}
                answeredCommentJump={answeredCommentJump}
                onSendToClaude={onSendToClaude}
                repoRoot={repoRoot}
                prNumber={prNumber}
                searchQuery={searchQuery}
                activeSearchMatch={activeSearchMatch}
                answeredSearchMatch={answeredSearchMatch}
                reservedHeight={reservedDiffHeight}
                onHeightChange={boundsEditors ? setDrawnDiffHeight : undefined}
                onOpenFile={onOpenFile}
              />
            ) : (
              <LegacyDiffBody
                file={file}
                viewMode={viewMode}
                repoPath={repoPath}
                repoRoot={repoRoot}
                commitHash={commitHash}
                autoExpandAll={autoExpandAll}
                annotationsByLine={annotationsByLine}
                prCommentsByLine={prCommentsByLine}
                expandedCommentLines={expandedCommentLines}
                toggleCommentLine={toggleCommentLine}
                highlightCommentLine={highlightCommentLine}
                highlightLineRef={highlightLineRef}
                searchQuery={searchQuery}
                activeSearchMatch={activeSearchMatch}
                syncSplitScroll={syncSplitScroll}
                onAddAnnotation={onAddAnnotation}
                onDeleteAnnotation={onDeleteAnnotation}
                onEditAnnotation={onEditAnnotation}
                onSendToClaude={onSendToClaude}
                prNumber={prNumber}
              />
            )}
          </div>
        )}

        {/* Sticky annotation input — rendered outside overflow-x-auto so sticky works against the outer scroll container */}
        {expanded && hasBeenVisible && writingComment && (
          <div className={isStickyDisabled() ? "z-20" : "sticky bottom-0 z-20"}>
            <AnnotationInput
              filePath={file.path}
              lineNumber={activeAnnotationLine.lineNumber}
              suggestionText={suggestionText}
              onSubmit={(text) =>
                onSubmitAnnotation(
                  file.path,
                  activeAnnotationLine.lineNumber,
                  activeAnnotationLine.side,
                  text,
                )
              }
              onSubmitReview={
                onSubmitReviewComment
                  ? (text) =>
                      onSubmitReviewComment(
                        file.path,
                        activeAnnotationLine.lineNumber,
                        activeAnnotationLine.side,
                        text,
                      )
                  : undefined
              }
              onCancel={() =>
                onAddAnnotation(
                  file.path,
                  activeAnnotationLine.lineNumber,
                  activeAnnotationLine.side,
                )
              }
            />
          </div>
        )}
      </div>
    );
  }
), (prev, next) =>
  prev.file.path === next.file.path &&
  prev.expanded === next.expanded &&
  prev.viewMode === next.viewMode &&
  prev.layout === next.layout &&
  prev.onChangeNavigator === next.onChangeNavigator &&
  prev.repoPath === next.repoPath &&
  prev.commitHash === next.commitHash &&
  prev.annotations.length === next.annotations.length &&
  prev.activeAnnotationLine === next.activeAnnotationLine &&
  prev.prComments.length === next.prComments.length &&
  prev.searchQuery === next.searchQuery &&
  prev.activeSearchMatch?.hunkIndex === next.activeSearchMatch?.hunkIndex &&
  prev.activeSearchMatch?.lineIndex === next.activeSearchMatch?.lineIndex &&
  prev.activeSearchMatch?.revealRequest === next.activeSearchMatch?.revealRequest &&
  prev.onToggleExpanded === next.onToggleExpanded &&
  prev.onAddAnnotation === next.onAddAnnotation &&
  prev.onSubmitAnnotation === next.onSubmitAnnotation &&
  prev.onSubmitReviewComment === next.onSubmitReviewComment &&
  prev.onDeleteAnnotation === next.onDeleteAnnotation &&
  prev.onEditAnnotation === next.onEditAnnotation &&
  prev.autoExpandAll === next.autoExpandAll &&
  prev.highlightCommentLine === next.highlightCommentLine &&
  prev.onSendToClaude === next.onSendToClaude &&
  prev.prNumber === next.prNumber
);

export { DiffFileCard };
export type { DiffFileCardProps };
