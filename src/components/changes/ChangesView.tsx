import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useCopyToClipboard } from "../../hooks/useCopyToClipboard";
import { DiffFileCard } from "./DiffFileCard";
import type { ChangeNavigator } from "./MonacoDiffBody";
import { useDiscardChanges } from "./useDiscardChanges";
import { useWorkspaceStore } from "../../stores/workspaceStore";
import { usePrStore } from "../../stores/prStore";
import { Button } from "../ui/Button";
import { useChangesData } from "../../hooks/useChangesData";
import { useGitUser } from "../../hooks/useGitUser";
import { useFileNavigation } from "../../hooks/useFileNavigation";
import { useDiffSearch } from "../../hooks/useDiffSearch";
import { isTypingTarget } from "../../lib/typingTarget";
import { useLayoutStore } from "../../stores/layoutStore";
import { lifecycleManager } from "../../services/lifecycleManager";
import { PAGE_OF_CARDS_ATTRIBUTE, useMonacoDiffEnabled } from "../../services/monaco/renderer";
import type { DiffLayout } from "../../services/monaco/renderer";

import { sendPrCommentToClaude } from "../../services/sendPrCommentToClaude";
import { ensureAgentSession, writeToSession, focusAgentTab } from "../../services/agentMessenger";
import { formatAnnotationsMessage } from "../../services/formatAnnotationsMessage";
import { Trash2, Check, Copy, ChevronLeft, ChevronRight } from "lucide-react";
import type { CommitInfo, DiffTarget, PrComment } from "../../types";
import { normalizeDiffViewMode } from "../../types";
import { useAnnotationActions } from "./useAnnotationActions";
import { ChangesToolbar } from "./ChangesToolbar";
import { CommitJumpBar } from "./CommitJumpBar";
import { DiscardDialog } from "./DiscardDialog";
import { AnnotationBar } from "./AnnotationBar";

const EMPTY_COMMENTS: PrComment[] = [];
import { formatRelativeTime } from "./formatRelativeTime";
import { useAppConfig } from "../../hooks/useAppConfig";

interface ChangesViewProps {
  worktreeId: string;
  paneId: string;
  repoPath: string;
  diffTarget?: DiffTarget;
}

interface CommitNav {
  position: number;
  total: number;
  hasPrev: boolean;
  hasNext: boolean;
  onPrev: () => void;
  onNext: () => void;
}

function CommitHeader({ commit, gitUser, nav }: { commit: CommitInfo; gitUser: string | null; nav: CommitNav | null }) {
  const firstNewline = commit.message.indexOf("\n");
  const subject = firstNewline === -1 ? commit.message : commit.message.slice(0, firstNewline);
  const body = firstNewline === -1 ? "" : commit.message.slice(firstNewline + 1).trim();
  const { copied, copy: handleCopy } = useCopyToClipboard();
  const [bodyExpanded, setBodyExpanded] = useState(false);
  const [bodyOverflows, setBodyOverflows] = useState(false);
  const bodyRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setBodyExpanded(false);
  }, [commit.hash]);

  useLayoutEffect(() => {
    const el = bodyRef.current;
    if (!el) return;
    // scrollHeight reports full content height whether the body is clamped or
    // expanded, so compare it to the 2-line collapsed height to decide whether
    // a toggle is needed. +1 tolerates sub-pixel rounding at exactly 2 lines.
    // Relies on the element carrying an explicit numeric line-height (the
    // leading-relaxed class) — a "normal" line-height would parse to NaN.
    const measure = () => {
      const lineHeight = parseFloat(getComputedStyle(el).lineHeight);
      setBodyOverflows(el.scrollHeight > lineHeight * 2 + 1);
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [body]);

  const isYou = gitUser != null && commit.author.toLowerCase() === gitUser.toLowerCase();

  return (
    <div className="px-4 py-2 border-b border-border-default bg-bg-secondary flex-shrink-0">
      <div className="flex items-start gap-3">
        <div className="text-sm font-semibold text-text-primary leading-snug flex-1 min-w-0">
          {subject}
        </div>
        {nav && nav.total > 1 && (
          <div className="flex items-center gap-1 text-[11px] text-text-tertiary shrink-0">
            <span className="font-mono mr-1">{nav.position} of {nav.total}</span>
            <button
              type="button"
              onClick={nav.onPrev}
              disabled={!nav.hasPrev}
              title="Previous commit (j)"
              className="p-1 rounded hover:bg-bg-hover hover:text-text-primary disabled:opacity-30 disabled:hover:bg-transparent disabled:hover:text-text-tertiary transition-colors"
            >
              <ChevronLeft size={13} />
            </button>
            <button
              type="button"
              onClick={nav.onNext}
              disabled={!nav.hasNext}
              title="Next commit (k)"
              className="p-1 rounded hover:bg-bg-hover hover:text-text-primary disabled:opacity-30 disabled:hover:bg-transparent disabled:hover:text-text-tertiary transition-colors"
            >
              <ChevronRight size={13} />
            </button>
          </div>
        )}
      </div>
      {body && (
        <>
          <div
            ref={bodyRef}
            className={`text-xs text-text-secondary whitespace-pre-wrap leading-relaxed mt-1 ${
              bodyExpanded ? "" : "line-clamp-2"
            }`}
          >
            {body}
          </div>
          {bodyOverflows && (
            <button
              type="button"
              onClick={() => setBodyExpanded((v) => !v)}
              aria-expanded={bodyExpanded}
              className="text-accent-primary text-[11px] mt-1 bg-transparent border-none cursor-pointer p-0 font-[inherit] hover:underline"
            >
              {bodyExpanded ? "Show less" : "Show more"}
            </button>
          )}
        </>
      )}
      <div className="flex items-center gap-2 mt-1 text-[10px] text-text-tertiary">
        <button
          onClick={() => handleCopy(commit.hash)}
          className="flex items-center gap-1 font-mono hover:text-text-primary transition-colors group"
          title="Copy full hash"
        >
          <span>{commit.hash}</span>
          {copied
            ? <Check size={10} className="text-diff-added" />
            : <Copy size={10} className="opacity-0 group-hover:opacity-100 transition-opacity" />
          }
        </button>
        <span>·</span>
        <span className={isYou ? "text-text-tertiary" : "text-accent-primary"}>
          {isYou ? "You" : commit.author}
        </span>
        <span>·</span>
        <span>{formatRelativeTime(commit.timestamp)}</span>
      </div>
    </div>
  );
}

function ChangesView({ worktreeId, paneId, repoPath, diffTarget }: ChangesViewProps) {
  const rootRef = useRef<HTMLDivElement>(null);
  const panelTab = useWorkspaceStore((s) => s.changesViewMode[worktreeId]) ?? "changes";
  // Map panel tab to data view mode — "pr" tab doesn't affect data fetching
  const viewMode = panelTab === "commits" ? "commits" : "changes";
  const [selectedCommitIndex, setSelectedCommitIndex] = useState<number | null>(null);
  const { config: appCfg } = useAppConfig();
  const defaultDiffView = normalizeDiffViewMode(appCfg?.defaultDiffViewMode);
  const diffViewMode = useWorkspaceStore((s) => s.diffViewMode[worktreeId]) ?? defaultDiffView;
  const setDiffViewMode = useWorkspaceStore((s) => s.setDiffViewMode);
  const prComments = usePrStore((s) => s.prDetail[worktreeId]?.comments ?? EMPTY_COMMENTS);
  const worktree = useWorkspaceStore((s) => s.worktrees.find((w) => w.id === worktreeId));
  // `repoPath` is the worktree's checkout (PaneView passes worktree.path) and is
  // what git reads need. Config-keyed calls (per-repo config, GitHub token) must
  // use the repo root instead — hashing the worktree path finds an empty config.
  const repoRoot = worktree?.repoPath ?? repoPath;
  const pr = worktree?.prStatus ?? null;
  const hasPr = pr !== null;
  const showPrComments = useWorkspaceStore((s) => s.showPrComments[worktreeId] ?? (pr !== null));
  const setShowPrComments = useWorkspaceStore((s) => s.setShowPrComments);
  const setJumpToComment = usePrStore((s) => s.setJumpToComment);
  const clearJumpToComment = usePrStore((s) => s.clearJumpToComment);

  const { commits, upstreamCommits, displayFiles, uncommittedFiles, committedFiles, refetchUncommitted } = useChangesData(
    repoPath, viewMode, selectedCommitIndex, pr?.baseBranch ?? worktree?.stackParent ?? undefined,
    pr?.mergeCommitSha ?? undefined, undefined, /* clampDrift */ !pr,
  );

  const gitUser = useGitUser(repoPath);

  // Combined list: branch commits first, then upstream
  const allCommits = useMemo(
    () => [...commits, ...upstreamCommits],
    [commits, upstreamCommits],
  );

  const {
    annotations,
    activeAnnotationLine,
    handleAddAnnotation,
    handleSubmitAnnotation,
    handleSubmitReviewComment,
    handleDeleteAnnotation,
    handleEditAnnotation,
    clearAnnotations,
    resetActiveAnnotation,
  } = useAnnotationActions(worktreeId, viewMode, selectedCommitIndex, commits);

  const {
    collapsedFiles,
    setCollapsedFiles,
    setActiveFilePath,
    focusedFilePath,
    fileRefs,
    handleToggleExpanded,
    expandAll,
    collapseAll,
    handleSelectFile,
  } = useFileNavigation(displayFiles, viewMode);

  // "Open file" on a card: the card's own version of the file, as a click on
  // it in the file list opens it. In the changes view a path changed both
  // in commits and since lists its uncommitted version, and the tab follows
  // the diff target, so name that version.
  const handleOpenFile = useCallback((path: string) => {
    if (viewMode !== "changes") {
      handleSelectFile(path);
      return;
    }
    lifecycleManager.openDiffPreview(worktreeId, {
      type: "file",
      filePath: path,
      isUncommitted: uncommittedFiles.some((file) => file.path === path),
    });
  }, [viewMode, handleSelectFile, worktreeId, uncommittedFiles]);

  const [expandFullFile, setExpandFullFile] = useState(false);
  const { copied: copiedPath, copy: copyPath } = useCopyToClipboard();

  useEffect(() => {
    setExpandFullFile(false);
    // Clear PR comment highlight when switching files
    setHighlightComment((prev) => {
      if (prev && prev.filePath !== focusedFilePath) return null;
      return prev;
    });
  }, [focusedFilePath]);

  const {
    searchOpen,
    setSearchOpen,
    searchQuery,
    setSearchQuery,
    searchInputRef,
    matches,
    currentMatchIndex,
    navigateMatch,
    activeSearchMatch,
  } = useDiffSearch(displayFiles, setCollapsedFiles, setActiveFilePath, worktreeId, paneId);

  const handleSendPrComment = useCallback(
    (comment: PrComment) => {
      sendPrCommentToClaude(worktreeId, repoRoot, comment);
    },
    [worktreeId, repoRoot],
  );

  const sendingAnnotations = useRef(false);
  const handleSendAnnotations = useCallback(async () => {
    if (annotations.length === 0 || sendingAnnotations.current) return;
    sendingAnnotations.current = true;
    try {
      const message = formatAnnotationsMessage(annotations, displayFiles);
      let session;
      try {
        session = await ensureAgentSession(worktreeId, repoRoot);
      } catch {
        return;
      }
      if (!session?.sessionId) return;
      await writeToSession(session.sessionId, message);
      clearAnnotations(worktreeId);
      focusAgentTab(worktreeId);
    } finally {
      sendingAnnotations.current = false;
    }
  }, [annotations, displayFiles, worktreeId, repoRoot, clearAnnotations]);

  const {
    discardTarget,
    handleDiscardFile,
    handleDiscardAll,
    handleCancelDiscard,
    handleConfirmDiscard,
  } = useDiscardChanges(repoPath, uncommittedFiles, refetchUncommitted);

  // State for highlighting a PR comment line (auto-expands the thread and scrolls)
  const [highlightComment, setHighlightComment] = useState<{ filePath: string; line: number } | null>(null);

  const handleJumpToComment = useCallback(
    (filePath: string, line: number) => {
      handleSelectFile(filePath);
      setHighlightComment({ filePath, line });
    },
    [handleSelectFile],
  );

  useEffect(() => {
    setJumpToComment(worktreeId, handleJumpToComment);
    return () => clearJumpToComment(worktreeId);
  }, [worktreeId, handleJumpToComment, setJumpToComment, clearJumpToComment]);

  const handleSelectCommit = useCallback((index: number) => {
    setSelectedCommitIndex(index);
    resetActiveAnnotation();
  }, [resetActiveAnnotation]);

  // Keep a ref so the diffTarget effect can read allCommits without depending on it.
  // allCommits changes every 10s (commit poll) which would otherwise re-trigger scroll.
  const allCommitsRef = useRef(allCommits);
  allCommitsRef.current = allCommits;

  // Annotations are scoped to a (filePath, lineNumber) within a specific
  // commit/working-tree snapshot. When the preview tab swaps to a new target,
  // any open-but-unsubmitted annotation input would otherwise persist and end
  // up saved against the wrong commit's content.
  useEffect(() => {
    resetActiveAnnotation();
  }, [diffTarget?.type, diffTarget?.filePath, diffTarget?.commitHash, diffTarget?.isUncommitted, resetActiveAnnotation]);

  // Drive display from diffTarget prop (replaces DOM event listeners)
  useEffect(() => {
    if (!diffTarget) return;
    if (diffTarget.type === "file" && diffTarget.filePath) {
      handleSelectFile(diffTarget.filePath);
      if (diffTarget.scrollToLine) {
        // DiffFileCard handles scrolling to the exact comment line via highlightLineRef
        setHighlightComment({ filePath: diffTarget.filePath, line: diffTarget.scrollToLine });
      } else {
        setHighlightComment(null);
      }
    } else if (diffTarget.type === "commit" && diffTarget.commitHash) {
      const commitIndex = allCommitsRef.current.findIndex((c) => c.hash === diffTarget.commitHash);
      if (commitIndex !== -1) {
        handleSelectCommit(commitIndex);
      }
      if (diffTarget.scrollToFile) {
        const scrollPath = diffTarget.scrollToFile;
        requestAnimationFrame(() => {
          const el = fileRefs.current.get(scrollPath);
          if (el) el.scrollIntoView({ behavior: "smooth", block: "start" });
        });
      }
    }
  }, [diffTarget, handleSelectFile, handleSelectCommit, fileRefs]);

  // j/k navigate prev/next commit within the branch's commits-vs-base list.
  useEffect(() => {
    if (viewMode !== "commits" || selectedCommitIndex === null) return;
    if (selectedCommitIndex >= commits.length) return;
    function handleKeyDown(e: KeyboardEvent) {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (isTypingTarget(e.target)) return;
      if (e.key === "j" && selectedCommitIndex! > 0) {
        e.preventDefault();
        handleSelectCommit(selectedCommitIndex! - 1);
      } else if (e.key === "k" && selectedCommitIndex! < commits.length - 1) {
        e.preventDefault();
        handleSelectCommit(selectedCommitIndex! + 1);
      }
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [viewMode, selectedCommitIndex, commits.length, handleSelectCommit]);

  // Recovery: when a commit diffTarget is set but allCommits was empty at mount time
  // (session restore, or refocusing a tab before the first fetch resolves), re-apply
  // once commits load. Guard on selectedCommitIndex === null so we don't interfere
  // with user navigation after the initial selection.
  useEffect(() => {
    if (
      diffTarget?.type !== "commit" ||
      !diffTarget.commitHash ||
      selectedCommitIndex !== null ||
      allCommits.length === 0
    ) return;
    const commitIndex = allCommits.findIndex((c) => c.hash === diffTarget.commitHash);
    if (commitIndex !== -1) {
      handleSelectCommit(commitIndex);
    }
  }, [allCommits, diffTarget, selectedCommitIndex, handleSelectCommit]);

  // Recovery: when a file diffTarget is set but displayFiles was empty at mount time
  // (new tab created before the first fetch resolves), re-apply file selection +
  // scroll once displayFiles loads. The render from displayFiles changing already
  // resolves focusedFile, but the scroll and uncollapse from handleSelectFile are
  // needed since the primary effect's scroll found no DOM ref on the first pass.
  // Track which diffTarget filePath we last successfully applied so we don't re-fire
  // on every displayFiles poll tick.
  const appliedFileTargetPath = useRef<string | null>(null);
  useEffect(() => {
    appliedFileTargetPath.current = null;
  }, [diffTarget]);
  useEffect(() => {
    if (
      diffTarget?.type !== "file" ||
      !diffTarget.filePath ||
      displayFiles.length === 0 ||
      appliedFileTargetPath.current === diffTarget.filePath
    ) return;
    const fileExists = displayFiles.some((f) => f.path === diffTarget.filePath);
    if (fileExists) {
      appliedFileTargetPath.current = diffTarget.filePath;
      handleSelectFile(diffTarget.filePath);
      if (diffTarget.scrollToLine) {
        // DiffFileCard handles scrolling to the exact comment line
        setHighlightComment({ filePath: diffTarget.filePath, line: diffTarget.scrollToLine });
      } else {
        requestAnimationFrame(() => {
          const el = fileRefs.current.get(diffTarget.filePath!);
          if (el) el.scrollIntoView({ behavior: "smooth", block: "start" });
        });
      }
    }
  }, [displayFiles, diffTarget, handleSelectFile, fileRefs]);

  // When a committed file is focused and the same path exists in uncommitted,
  // displayFiles only has the uncommitted version — look in committedFiles instead.
  const focusedFile = focusedFilePath
    ? (diffTarget?.isUncommitted === false
        ? committedFiles.find((f) => f.path === focusedFilePath)
        : null
      ) ?? displayFiles.find((f) => f.path === focusedFilePath)
    : null;

  // Debug: log once per filePath when focused file can't be resolved despite data
  // being loaded. This is the state that produces the blank-screen bug.
  const lastWarnedPath = useRef<string | null>(null);
  if (focusedFilePath && !focusedFile && displayFiles.length > 0) {
    if (lastWarnedPath.current !== focusedFilePath) {
      lastWarnedPath.current = focusedFilePath;
      console.warn("[ChangesView] blank-screen state: focusedFilePath=%s not found in %d displayFiles (isUncommitted=%s, paths: %s)",
        focusedFilePath, displayFiles.length, diffTarget?.isUncommitted,
        displayFiles.map((f) => f.path).join(", "));
    }
  } else {
    lastWarnedPath.current = null;
  }

  const filesToRender = focusedFile ? [focusedFile] : displayFiles;

  // One focused file drawn by Monaco fills the tab, and its editor scrolls
  // itself. Anything else is a page of cards that scrolls as a whole.
  const layout: DiffLayout = filesToRender.length === 1 && focusedFilePath ? "fill" : "stacked";
  const monacoFills = useMonacoDiffEnabled(layout) && layout === "fill";

  // The way to step through the focused file's changes, while there are any
  // to step through: Monaco draws its diff. `null` for an added or deleted
  // file, a collapsed card, a markdown file shown rendered and a file that
  // cannot be drawn. In state, so that the toolbar's arrows come and go with it.
  const [changeNavigator, setChangeNavigator] = useState<ChangeNavigator | null>(null);
  const registerChangeNavigator = useCallback(
    // Wrapped: handed a function, a state setter calls it for the next state.
    (navigator: ChangeNavigator | null) => setChangeNavigator(() => navigator),
    [],
  );

  // F7 / Shift+F7 go to the next / previous change. On window and gated by
  // activePaneId, like the search keys in useDiffSearch: the key works with
  // focus in the editor or anywhere else, but only for the active pane.
  // Monaco's own F7 commands are unbound (`keepOnlyReadingKeys`), so the key
  // gets here.
  // With no changes to step through the key is left alone.
  useEffect(() => {
    if (!changeNavigator) return;
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key !== "F7" || e.metaKey || e.ctrlKey || e.altKey) return;
      if (useLayoutStore.getState().activePaneId[worktreeId] !== paneId) return;
      e.preventDefault();
      changeNavigator?.(e.shiftKey ? "previous" : "next");
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [changeNavigator, worktreeId, paneId]);

  const activeCommitHash =
    viewMode === "commits" && selectedCommitIndex !== null && allCommits[selectedCommitIndex]
      ? allCommits[selectedCommitIndex].hash
      : undefined;

  return (
    <div ref={rootRef} className="flex flex-col h-full relative">
        <div className="flex-1 flex flex-col min-w-0 h-full">
          <ChangesToolbar
            focusedFilePath={focusedFilePath}
            displayFiles={displayFiles}
            viewMode={viewMode}
            selectedCommitIndex={selectedCommitIndex}
            diffViewMode={diffViewMode}
            setDiffViewMode={setDiffViewMode}
            worktreeId={worktreeId}
            repoPath={repoPath}
            searchOpen={searchOpen}
            setSearchOpen={setSearchOpen}
            searchQuery={searchQuery}
            setSearchQuery={setSearchQuery}
            searchInputRef={searchInputRef}
            matches={matches}
            currentMatchIndex={currentMatchIndex}
            navigateMatch={navigateMatch}
            expandFullFile={expandFullFile}
            setExpandFullFile={setExpandFullFile}
            onNavigateChange={changeNavigator ?? undefined}
            copiedPath={copiedPath}
            copyPath={copyPath}
            expandAll={expandAll}
            collapseAll={collapseAll}
            pr={pr}
            showPrComments={showPrComments}
            setShowPrComments={setShowPrComments}
            appConfig={appCfg}
          />
          {/* Jump bar for commit diffs with multiple files — outside scroll container so it's always visible */}
          {viewMode === "commits" && selectedCommitIndex !== null && displayFiles.length > 1 && (
            <CommitJumpBar
              displayFiles={displayFiles}
              focusedFilePath={focusedFilePath}
              fileRefs={fileRefs}
            />
          )}
          {viewMode === "commits" && selectedCommitIndex !== null && allCommits[selectedCommitIndex] && (
            <CommitHeader
              commit={allCommits[selectedCommitIndex]}
              gitUser={gitUser}
              nav={
                selectedCommitIndex < commits.length
                  ? {
                      position: selectedCommitIndex + 1,
                      total: commits.length,
                      hasPrev: selectedCommitIndex > 0,
                      hasNext: selectedCommitIndex < commits.length - 1,
                      onPrev: () => handleSelectCommit(selectedCommitIndex - 1),
                      onNext: () => handleSelectCommit(selectedCommitIndex + 1),
                    }
                  : null
              }
            />
          )}
          {/* Marked while it is what scrolls the cards up and down: the Monaco
              renderer finds the page of cards by the mark (`PAGE_OF_CARDS`). */}
          <div
            {...{ [PAGE_OF_CARDS_ATTRIBUTE]: monacoFills ? undefined : "" }}
            className={monacoFills
              ? "flex-1 min-h-0 min-w-0 flex flex-col overflow-hidden"
              : "flex-1 overflow-y-auto min-w-0"}
          >
            {/* Uncommitted section header with Discard All */}
            {!focusedFilePath && viewMode === "changes" && uncommittedFiles.length > 0 && (
              <div className="flex items-center gap-2 px-3 py-1.5 bg-bg-secondary border-b border-border-default">
                <span className="text-[10px] font-medium text-text-secondary">
                  Uncommitted ({uncommittedFiles.length})
                </span>
                <div className="ml-auto">
                  <Button
                    size="sm"
                    variant="danger"
                    onClick={handleDiscardAll}
                  >
                    <Trash2 size={12} className="mr-1" />
                    Discard All
                  </Button>
                </div>
              </div>
            )}
            {filesToRender.map((file) => {
              const isUncommitted = uncommittedFiles.some((u) => u.path === file.path);
              return (
              <DiffFileCard
                key={file.path}
                ref={(el) => {
                  if (el) {
                    fileRefs.current.set(file.path, el);
                  } else {
                    fileRefs.current.delete(file.path);
                  }
                }}
                file={file}
                expanded={!collapsedFiles.has(file.path)}
                autoExpandAll={focusedFilePath ? expandFullFile : undefined}
                onToggleExpanded={handleToggleExpanded}
                viewMode={diffViewMode}
                layout={layout}
                onChangeNavigator={monacoFills ? registerChangeNavigator : undefined}
                annotations={annotations}
                activeAnnotationLine={activeAnnotationLine}
                onAddAnnotation={handleAddAnnotation}
                onSubmitAnnotation={handleSubmitAnnotation}
                onSubmitReviewComment={hasPr ? handleSubmitReviewComment : undefined}
                onDeleteAnnotation={handleDeleteAnnotation}
                onEditAnnotation={handleEditAnnotation}
                prComments={showPrComments ? prComments : []}
                repoPath={repoPath}
                repoRoot={repoRoot}
                commitHash={activeCommitHash}
                searchQuery={searchQuery}
                activeSearchMatch={
                  activeSearchMatch?.filePath === file.path
                    ? {
                        hunkIndex: activeSearchMatch.hunkIndex,
                        lineIndex: activeSearchMatch.lineIndex,
                        revealRequest: activeSearchMatch.revealRequest,
                      }
                    : null
                }
                onDiscardFile={viewMode === "changes" && isUncommitted ? handleDiscardFile : undefined}
                onOpenFile={handleOpenFile}
                highlightCommentLine={
                  highlightComment?.filePath === file.path ? highlightComment.line : null
                }
                onSendToClaude={handleSendPrComment}
                prNumber={pr?.number}
              />
              );
            })}

            {displayFiles.length === 0 && (
              <div className="flex flex-col items-center justify-center flex-1 text-text-tertiary text-sm gap-1">
                {viewMode === "commits" && selectedCommitIndex === null ? (
                  <span>Select a commit to view its changes</span>
                ) : (
                  <span>No changes to display</span>
                )}
              </div>
            )}
          </div>
        </div>

      {/* Discard confirmation dialog */}
      <DiscardDialog
        discardTarget={discardTarget}
        uncommittedCount={uncommittedFiles.length}
        onCancel={handleCancelDiscard}
        onConfirm={handleConfirmDiscard}
      />

      {/* Floating review comment bar */}
      {annotations.length > 0 && (
        <AnnotationBar
          count={annotations.length}
          onClearAll={() => clearAnnotations(worktreeId)}
          onSendToClaude={handleSendAnnotations}
        />
      )}
    </div>
  );
}

export { ChangesView };
export type { ChangesViewProps };
