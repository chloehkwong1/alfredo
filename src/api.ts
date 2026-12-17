import { invoke, Channel } from "@tauri-apps/api/core";
import type {
  AgentType,
  AppConfig,
  ClaudeRegistryEntry,
  DetectedServer,
  StopDetectedResult,
  CommitInfo,
  DiffFile,
  EffectiveConfig,
  FileLine,
  GifResult,
  GlobalAppConfig,
  KanbanColumn,
  OrchestrationRule,
  LinearTicket,
  PortClaimResult,
  TakePortResult,
  PrAssociationRef,
  PrFileViewedStates,
  PrStatus,
  PtyEvent,
  RepoMode,
  RepoSharedConfig,
  ReviewCommentInput,
  ReviewVerdict,
  Session,
  SessionType,
  WhatsNewEntry,
  Worktree,
  WorktreeSource,
  WorkflowRunLog,
} from "./types";

// ── PTY ─────────────────────────────────────────────────────────

export function spawnPty(
  worktreeId: string,
  worktreePath: string,
  mode: "shell" | "claude" | "codex" | "gemini" | "aider",
  args: string[],
  onData: Channel<PtyEvent>,
  agentType?: AgentType,
  sessionType?: SessionType,
  assignedPort?: number,
  portEnvVar?: string,
  repoPath?: string,
): Promise<string> {
  return invoke("spawn_pty", { worktreeId, worktreePath, repoPath, mode, args, onData, agentType, sessionType, assignedPort, portEnvVar });
}

export function writePty(sessionId: string, data: number[]): Promise<void> {
  return invoke("write_pty", { sessionId, data });
}

export function resizePty(
  sessionId: string,
  rows: number,
  cols: number,
): Promise<void> {
  return invoke("resize_pty", { sessionId, rows, cols });
}

export function closePty(sessionId: string): Promise<void> {
  return invoke("close_pty", { sessionId });
}

/** List all active PTY sessions on the Rust backend. */
export function listSessions(): Promise<Session[]> {
  return invoke("list_sessions");
}

/**
 * Reattach to an existing PTY session with a new IPC channel.
 * Returns the worktree_id the session belongs to.
 */
export function reattachPty(
  sessionId: string,
  onData: Channel<PtyEvent>,
): Promise<string> {
  return invoke("reattach_pty", { sessionId, onData });
}

export function detectAvailableAgents(): Promise<string[]> {
  return invoke("detect_available_agents");
}

/** Helper: create a Channel for PTY events with a callback. */
export function createPtyChannel(
  onEvent: (event: PtyEvent) => void,
): Channel<PtyEvent> {
  const channel = new Channel<PtyEvent>();
  channel.onmessage = onEvent;
  return channel;
}

// ── Worktree ────────────────────────────────────────────────────

export function createWorktreeFrom(
  repoPath: string,
  source: WorktreeSource,
): Promise<Worktree> {
  return invoke("create_worktree_from", { repoPath, source });
}

export function createWorktree(
  repoPath: string,
  branchName: string,
  baseBranch: string,
): Promise<Worktree> {
  return invoke("create_worktree", { repoPath, branchName, baseBranch });
}

export function runSetupScripts(
  repoPath: string,
  worktreePath: string,
): Promise<void> {
  return invoke("run_setup_scripts", { repoPath, worktreePath });
}

/** With `goneFrom` (the folder of a worktree that vanished outside Alfredo),
 *  Rust refuses while that folder still exists and otherwise only prunes:
 *  no folder and no branch is deleted. */
export function deleteWorktree(
  repoPath: string,
  worktreeName: string,
  force = true,
  goneFrom?: string,
): Promise<void> {
  return invoke("delete_worktree", { repoPath, worktreeName, force, goneFrom });
}

/** Uncommitted work a worktree delete would destroy. `untracked` files are the
 *  dangerous ones — they show +0/-0 in the diff badge but are wiped on delete. */
export interface WorktreeDirtyState {
  untracked: string[];
  uncommitted: string[];
  /** Gitignored paths that don't look regenerable (design mockups, plan docs,
   *  local notes). Invisible to plain `git status`, so a worktree holding only
   *  these reads as completely clean. Build output is filtered out backend-side. */
  ignored: string[];
}

/** `repoPath` (the main checkout) lets the backend filter gitignored files
 *  that are recoverable copies — a setup-script `.env`, a symlinked config. */
export function worktreeDirtyState(
  worktreePath: string,
  repoPath?: string,
): Promise<WorktreeDirtyState> {
  return invoke("worktree_dirty_state", { worktreePath, repoPath: repoPath ?? null });
}

export function getCommitsBehindMain(
  worktreePath: string,
  stackParent?: string | null,
): Promise<number> {
  return invoke("get_commits_behind_main", { worktreePath, stackParent: stackParent ?? null });
}

export function rebaseWorktree(
  worktreePath: string,
  stackParent?: string | null,
): Promise<RestackOutcome> {
  return invoke("rebase_worktree", { worktreePath, stackParent: stackParent ?? null });
}

export async function getAheadBehindOrigin(
  worktreePath: string,
  repoPath: string,
  forceFetch = false,
): Promise<[number, number] | null> {
  return invoke("get_ahead_behind_origin", { worktreePath, repoPath, forceFetch });
}

export async function gitPush(repoPath: string): Promise<void> {
  return invoke("git_push", { repoPath });
}

export async function gitPullRebase(repoPath: string): Promise<void> {
  return invoke("git_pull_rebase", { repoPath });
}

export async function gitPublishBranch(repoPath: string, branch: string): Promise<void> {
  return invoke("git_publish_branch", { repoPath, branch });
}

// ── Notes ───────────────────────────────────────────────────────

export function readWorktreeNotes(worktreePath: string): Promise<string> {
  return invoke("read_worktree_notes", { worktreePath });
}

export function writeWorktreeNotes(worktreePath: string, content: string): Promise<void> {
  return invoke("write_worktree_notes", { worktreePath, content });
}

// ── Git Ops ─────────────────────────────────────────────────────

export function setStackParent(
  repoPath: string,
  worktreeName: string,
  parentBranch: string | null,
): Promise<void> {
  return invoke("set_stack_parent", { repoPath, worktreeName, parentBranch });
}

/** What `restack_now` / `rebase_worktree` actually did — serde on the backend
 *  `RestackOutcome` enum (stack_manager.rs) owns these wire strings. The union
 *  lists the values current commands can emit; consumers must still keep a
 *  fallback arm for strings a future backend adds (e.g. a leaked
 *  "refusedStaleBaseline"), rather than mislabeling them. */
export type RestackOutcome = "rebased" | "alreadyUpToDate" | "skippedDirty" | "skippedRebaseInProgress";

export function restackNow(repoPath: string, worktreeName: string): Promise<RestackOutcome> {
  return invoke("restack_now", { repoPath, worktreeName });
}

/** Explicit push for a `needsPush` member — the user's half of native
 *  auto-sync's rebase-locally/push-explicitly contract. */
export async function pushStackBranch(repoPath: string, worktreeName: string): Promise<void> {
  return invoke("push_stack_branch", { repoPath, worktreeName });
}

/** What `restack_stack` actually did — mirrors `RestackStackSummary` in
 *  stack_manager.rs. A dirty-skipped member resolves Ok (nothing ran, nothing
 *  broke), so success toasts must consult `skippedDirty` before claiming the
 *  whole stack synced. `rootSkipReason` is set when the root's own sync was
 *  skipped/refused for a reason that leaves its state relative to the default
 *  branch unknown (as opposed to a benign "already synced" skip) — a bare
 *  success toast would be a false positive in that case. */
export interface RestackStackSummary {
  skippedDirty: string[];
  rebaseInProgress: string[];
  noStack: boolean;
  rootSkipReason: string | null;
  /** Per-branch failures ("branch: error") — the command resolves Ok even
   *  when members failed, so caveats gathered before a failure still arrive. */
  errors: string[];
}

export function restackStack(repoPath: string, worktreeName: string): Promise<RestackStackSummary> {
  return invoke("restack_stack", { repoPath, worktreeName });
}

/** Error-message prefix the backend returns when `expectNoRebase` was passed
 *  but the target tip moved since the caller's probe. Keep in sync with
 *  `ADOPT_NOT_CLEAN` in `src-tauri/src/stack_manager.rs`. */
export const STACK_ADOPT_NOT_CLEAN = "adopt-not-clean:";

/** `expectNoRebase` makes the backend refuse (with a `STACK_ADOPT_NOT_CLEAN`
 *  error) instead of rebasing when the branch isn't already on the target tip
 *  — the adopt fast path's guarantee that one-click adoption is metadata-only. */
export function changeStackBase(
  repoPath: string,
  worktreeName: string,
  newParent: string | null,
  expectNoRebase = false,
): Promise<void> {
  return invoke("change_stack_base", { repoPath, worktreeName, newParent, expectNoRebase });
}

export function resolveStackPending(repoPath: string, worktreeName: string): Promise<void> {
  return invoke("resolve_stack_pending", { repoPath, worktreeName });
}

export function prepareConflictHandoff(repoPath: string, worktreeName: string): Promise<string> {
  return invoke("prepare_conflict_handoff", { repoPath, worktreeName });
}

export function listWorktrees(repoPath: string): Promise<Worktree[]> {
  return invoke("list_worktrees", { repoPath });
}

export function countWorktrees(repoPath: string): Promise<number> {
  return invoke("count_worktrees", { repoPath });
}

export function adoptWorktree(
  repoPath: string,
  worktreePath: string,
  worktreeId: string,
): Promise<boolean> {
  return invoke("adopt_worktree", { repoPath, worktreePath, worktreeId });
}

/** Consumes the worktree's autostart marker; true when its creator asked for an agent. */
export function takeAutostartMarker(worktreePath: string): Promise<boolean> {
  return invoke("take_autostart_marker", { worktreePath });
}

export function getWorktreeDiffStats(
  worktreePath: string,
  stackParent?: string | null,
): Promise<[number, number]> {
  return invoke("get_worktree_diff_stats", { worktreePath, stackParent: stackParent ?? null });
}

export function setWorktreeColumn(
  repoPath: string,
  worktreeName: string,
  column: KanbanColumn,
): Promise<void> {
  return invoke("set_worktree_column", { repoPath, worktreeName, column });
}

/** Override the kanban column for several worktrees of one repo in a single
 *  write. Keys are worktree names, matching setWorktreeColumn. */
export function setWorktreeColumns(
  repoPath: string,
  assignments: Record<string, KanbanColumn>,
): Promise<void> {
  return invoke("set_worktree_columns", { repoPath, assignments });
}

export function setPrAssociation(
  repoPath: string,
  worktreeName: string,
  association: PrAssociationRef,
): Promise<void> {
  return invoke("set_pr_association", { repoPath, worktreeName, association });
}

/** Drop a worktree's persisted PR association — used when the tracked PR
 *  turns out to be gone (404) so a dangling number can't rehydrate a dead
 *  chip on the next launch. */
export function clearPrAssociation(repoPath: string, worktreeName: string): Promise<void> {
  return invoke("clear_pr_association", { repoPath, worktreeName });
}

/** Persist the manual sidebar card order for one or more kanban columns of a
 *  repo (personal config layer). Order is worktree names, top-first. */
export function setWorktreeOrders(
  repoPath: string,
  orders: Partial<Record<KanbanColumn, string[]>>,
): Promise<void> {
  return invoke("set_worktree_orders", { repoPath, orders });
}

/** Read the persisted manual sidebar card order for a repo (personal config
 *  layer only — never triggers config migration). */
export function getWorktreeOrder(
  repoPath: string,
): Promise<Partial<Record<KanbanColumn, string[]>>> {
  return invoke("get_worktree_order", { repoPath });
}

/** Read a repo's personal orchestration rules (personal config layer only —
 *  never triggers config migration). */
export function getOrchestrationRules(repoPath: string): Promise<OrchestrationRule[]> {
  return invoke("get_orchestration_rules", { repoPath });
}

/** Drop a worktree's persisted column override, reverting it to the
 *  auto-derived kanban column. Used to self-heal a stale auto-Done when the
 *  worktree's branch goes live again (reopened / reused with a new PR). */
export function clearWorktreeColumn(repoPath: string, worktreeName: string): Promise<void> {
  return invoke("clear_worktree_column", { repoPath, worktreeName });
}

export function claimWorktreePort(repoPath: string, worktreeName: string): Promise<PortClaimResult> {
  return invoke("claim_worktree_port", { repoPath, worktreeName });
}

export function releaseWorktreePort(repoPath: string, worktreeName: string): Promise<void> {
  return invoke("release_worktree_port", { repoPath, worktreeName });
}

/**
 * Release a worktree's port using its `id` — the key `port_assignments` is
 * stored under. Always prefer this over `releaseWorktreePort` at call sites
 * that have a Worktree: it reads `wt.id`, so no caller can accidentally pass
 * `wt.name` (the bug that made every release a silent no-op).
 */
export function releasePortFor(wt: { repoPath: string; id: string }): Promise<void> {
  return releaseWorktreePort(wt.repoPath, wt.id);
}

export function takeWorktreePort(
  repoPath: string,
  worktreeName: string,
  port: number,
): Promise<TakePortResult> {
  return invoke("take_worktree_port", { repoPath, worktreeName, port });
}

export function getAssignedWorktreePort(repoPath: string, worktreeName: string): Promise<number | null> {
  return invoke("get_assigned_worktree_port", { repoPath, worktreeName });
}

export function reconcileWorktreePorts(repoPath: string): Promise<string[]> {
  return invoke("reconcile_worktree_ports", { repoPath });
}

// ── Branch Mode ─────────────────────────────────────────────────

export function listBranches(repoPath: string, includeDefaultBranches?: boolean): Promise<Worktree[]> {
  return invoke("list_branches", { repoPath, includeDefaultBranches });
}

export function getActiveBranch(repoPath: string): Promise<string | null> {
  return invoke("get_active_branch", { repoPath });
}

// ── GitHub ──────────────────────────────────────────────────────

export function syncPrStatus(repoPath: string): Promise<PrStatus[]> {
  return invoke("sync_pr_status", { repoPath });
}

/** Null means the PR is gone (404) — deleted, or a number that never existed. */
export function getPrByNumber(repoPath: string, number: number): Promise<PrStatus | null> {
  return invoke("get_pr_by_number", { repoPath, number });
}

export function findPrForBranch(repoPath: string, branch: string): Promise<PrStatus | null> {
  return invoke("find_pr_for_branch", { repoPath, branch });
}

export function submitPrReview(
  repoPath: string,
  prNumber: number,
  event: ReviewVerdict,
  body: string,
  comments: ReviewCommentInput[]
): Promise<void> {
  return invoke("submit_pr_review", { repoPath, prNumber, event, body, comments });
}

export type MergeMethod = "squash" | "merge" | "rebase";

export function getRepoMergeMethods(repoPath: string): Promise<MergeMethod[]> {
  return invoke("get_repo_merge_methods", { repoPath });
}

export function mergePr(repoPath: string, prNumber: number, method: MergeMethod, headSha: string): Promise<void> {
  return invoke("merge_pr", { repoPath, prNumber, method, headSha });
}

/** Take a PR out of draft. Idempotent — an already-ready PR resolves cleanly. */
export function markPrReady(repoPath: string, prNumber: number): Promise<void> {
  return invoke("mark_pr_ready", { repoPath, prNumber });
}

export function replyToPrComment(
  repoPath: string,
  prNumber: number,
  commentId: number,
  body: string
): Promise<void> {
  return invoke("reply_to_pr_comment", { repoPath, prNumber, commentId, body });
}

export function setPrThreadResolved(repoPath: string, threadId: string, resolved: boolean): Promise<void> {
  return invoke("set_pr_thread_resolved", { repoPath, threadId, resolved });
}

export function getPrFileViewedStates(repoPath: string, prNumber: number): Promise<PrFileViewedStates> {
  return invoke("get_pr_file_viewed_states", { repoPath, prNumber });
}

export function setPrFileViewed(
  repoPath: string,
  prNodeId: string,
  path: string,
  viewed: boolean
): Promise<void> {
  return invoke("set_pr_file_viewed", { repoPath, prNodeId, path, viewed });
}

// ── GitHub Auth ─────────────────────────────────────────────────

export interface GhCliStatus {
  installed: boolean;
  authenticated: boolean;
  username: string | null;
}

export function githubAuthStatus(): Promise<GhCliStatus> {
  return invoke("github_auth_status");
}

export function githubAuthToken(): Promise<string> {
  return invoke("github_auth_token");
}

// ── GitHub Sync ─────────────────────────────────────────────────

export function setSyncRepoPaths(repoPaths: string[], activeBranches: string[]): Promise<void> {
  return invoke("set_sync_repo_paths", { repoPaths, activeBranches });
}

// ── Config ──────────────────────────────────────────────────────

export function getConfig(repoPath: string): Promise<AppConfig> {
  return invoke("get_config", { repoPath });
}

export function saveConfig(
  repoPath: string,
  config: AppConfig,
): Promise<void> {
  return invoke("save_config", { repoPath, config });
}

export function setRepoMode(
  repoPath: string,
  mode: RepoMode,
): Promise<void> {
  return invoke("set_repo_mode", { repoPath, mode });
}

export function getRepoConfigLayers(repoPath: string): Promise<EffectiveConfig> {
  return invoke("get_repo_config_layers", { repoPath });
}

export function readAlfredoJson(repoPath: string): Promise<RepoSharedConfig | null> {
  return invoke("read_alfredo_json", { repoPath });
}

export function writeAlfredoJson(repoPath: string, config: RepoSharedConfig): Promise<void> {
  return invoke("write_alfredo_json", { repoPath, config });
}

export function resetRepoOverrides(repoPath: string): Promise<void> {
  return invoke("reset_repo_overrides", { repoPath });
}

// ── Linear ──────────────────────────────────────────────────────

export function searchLinearIssues(
  query: string,
  teamId?: string,
): Promise<LinearTicket[]> {
  return invoke("search_linear_issues", { query, teamId: teamId ?? null });
}

export function listMyLinearIssues(): Promise<LinearTicket[]> {
  return invoke("list_my_linear_issues");
}

/** Fetch one issue with full context (including rendered comments).
 *  Accepts a UUID or a human identifier like "PRO-5196". */
export function getLinearIssue(issueId: string): Promise<LinearTicket> {
  return invoke("get_linear_issue", { issueId });
}

/** Persist a Linear ticket link for a worktree so the StatusBar chip survives restart. */
export function setWorktreeLinearTicket(
  repoPath: string,
  worktreeName: string,
  url: string,
  identifier: string,
): Promise<void> {
  return invoke("set_worktree_linear_ticket", { repoPath, worktreeName, url, identifier });
}

export function linearOAuthStart(): Promise<void> {
  return invoke("linear_oauth_start");
}

export function linearOAuthDisconnect(): Promise<void> {
  return invoke("linear_oauth_disconnect");
}

export interface LinearOAuthCompletePayload {
  displayName: string | null;
}

export interface LinearOAuthStatus {
  connected: boolean;
  displayName: string | null;
}

export function linearOAuthStatus(): Promise<LinearOAuthStatus> {
  return invoke("linear_oauth_status");
}

export function runArchiveScript(repoPath: string, worktreePath: string): Promise<void> {
  return invoke("run_archive_script", { repoPath, worktreePath });
}

// ── Diff ───────────────────────────────────────────────────────

export function getDiff(
  repoPath: string,
  defaultBranch?: string,
  mergeCommitSha?: string,
  clampDrift?: boolean,
): Promise<DiffFile[]> {
  return invoke<DiffFile[]>("get_diff", {
    repoPath,
    defaultBranch,
    mergeCommitSha,
    clampDrift,
  });
}

export function getUncommittedDiff(repoPath: string): Promise<DiffFile[]> {
  return invoke<DiffFile[]>("get_uncommitted_diff", { repoPath });
}

export function getFileContent(
  repoPath: string,
  filePath: string,
  commitHash?: string,
): Promise<string> {
  return invoke<string>("get_file_content", { repoPath, filePath, commitHash });
}

/** Full text of a diff side left off the diff list for size: the blob
 *  `blobOid`, or the working-tree file when it is null. Null when there is no
 *  text to draw: binary, over 5 MB, or a working-tree file that is gone. */
export function getOversizedDiffContent(
  repoPath: string,
  blobOid: string | null,
  filePath: string,
): Promise<string | null> {
  return invoke<string | null>("get_oversized_diff_content", { repoPath, blobOid, filePath });
}

export function toggleTaskListItem(
  repoPath: string,
  filePath: string,
  lineNumber: number,
  newChecked: boolean,
): Promise<void> {
  return invoke<void>("toggle_task_list_item", {
    repoPath,
    filePath,
    lineNumber,
    newChecked,
  });
}

export function getCommits(
  repoPath: string,
  defaultBranch?: string,
  mergeCommitSha?: string,
  clampDrift?: boolean,
): Promise<CommitInfo[]> {
  return invoke<CommitInfo[]>("get_commits", {
    repoPath,
    defaultBranch,
    mergeCommitSha,
    clampDrift,
  });
}

export function getFullCommits(repoPath: string, limit?: number): Promise<CommitInfo[]> {
  return invoke("get_full_commits", { repoPath, limit });
}

export function getGitUser(repoPath: string): Promise<string | null> {
  return invoke("get_git_user", { repoPath });
}

export function getDefaultBranch(repoPath: string): Promise<string> {
  return invoke("get_default_branch", { repoPath });
}

export function getDiffForCommit(
  repoPath: string,
  commitHash: string,
): Promise<DiffFile[]> {
  return invoke("get_diff_for_commit", { repoPath, commitHash });
}

export function getPrFiles(
  repoPath: string,
  prNumber: number,
): Promise<DiffFile[]> {
  return invoke("get_pr_files", { repoPath, prNumber });
}


export function getFileLines(
  repoPath: string,
  filePath: string,
  startLine: number,
  endLine: number,
  commitHash?: string,
): Promise<FileLine[]> {
  return invoke("get_file_lines", {
    repoPath,
    filePath,
    startLine,
    endLine,
    commitHash: commitHash ?? null,
  });
}

export interface DiscardFileInfo {
  path: string;
  oldPath?: string;
  status: string;
}

export function discardFile(
  repoPath: string,
  filePath: string,
  fileStatus: string,
): Promise<void> {
  return invoke("discard_file", { repoPath, filePath, fileStatus });
}

export function discardAllUncommitted(
  repoPath: string,
  files: DiscardFileInfo[],
): Promise<void> {
  return invoke("discard_all_uncommitted", { repoPath, files });
}

export function dropCommit(
  worktreePath: string,
  commitHash: string,
): Promise<void> {
  return invoke("drop_commit", { worktreePath, commitHash });
}

export function isCommitPushed(
  worktreePath: string,
  commitHash: string,
): Promise<boolean> {
  return invoke("is_commit_pushed", { worktreePath, commitHash });
}

// ── Repo ───────────────────────────────────────────────────────

export function validateGitRepo(path: string): Promise<boolean> {
  return invoke("validate_git_repo", { path });
}

// ── Check Runs ──────────────────────────────────────────────────

export function rerunFailedChecks(
  repoPath: string,
  checkSuiteId: number,
): Promise<void> {
  return invoke("rerun_failed_checks", { repoPath, checkSuiteId });
}

export function getJobLog(
  repoPath: string,
  jobId: number,
  jobName: string,
): Promise<WorkflowRunLog | null> {
  return invoke("get_job_log", { repoPath, jobId, jobName });
}

// ── Session Persistence ──────────────────────────────────────────────────────

export function saveSessionFile(
  repoPath: string,
  worktreeId: string,
  data: string,
): Promise<void> {
  return invoke("save_session_file", { repoPath, worktreeId, data });
}

export function loadSessionFile(
  repoPath: string,
  worktreeId: string,
): Promise<string | null> {
  return invoke("load_session_file", { repoPath, worktreeId });
}

export function pollClaudeRegistry(): Promise<ClaudeRegistryEntry[]> {
  return invoke<ClaudeRegistryEntry[]>("poll_claude_registry");
}

export function detectDevServers(
  worktreePaths: string[],
): Promise<DetectedServer[]> {
  return invoke<DetectedServer[]>("detect_dev_servers", { worktreePaths });
}

export function stopDetectedServers(
  worktreePath: string,
  worktreePaths: string[],
): Promise<StopDetectedResult> {
  return invoke<StopDetectedResult>("stop_detected_servers", {
    worktreePath,
    worktreePaths,
  });
}

/** Eagerly persist one tab's discovered Claude session id (write-through, Rust-side). */
export function recordResumeSessionId(
  repoPath: string,
  worktreeId: string,
  tabId: string,
  sessionId: string,
): Promise<void> {
  return invoke("record_resume_session_id", { repoPath, worktreeId, tabId, sessionId });
}

/** Load the resume-id sidecar (`{ tabId: sessionId }`) overlaid onto restored tabs. */
export function loadResumeSessionIds(
  repoPath: string,
  worktreeId: string,
): Promise<Record<string, string>> {
  return invoke("load_resume_session_ids", { repoPath, worktreeId });
}

/** Rename a worktree's persisted session blob + resume sidecar to a new
 *  worktree id after a branch switch re-ids it. Missing files are a no-op. */
export function migrateSessionFiles(
  repoPath: string,
  oldWorktreeId: string,
  newWorktreeId: string,
): Promise<void> {
  return invoke("migrate_session_files", { repoPath, oldWorktreeId, newWorktreeId });
}

export function deleteSessionFile(
  repoPath: string,
  worktreeId: string,
): Promise<void> {
  return invoke("delete_session_file", { repoPath, worktreeId });
}

export interface PtyDumpPaths {
  raw: string;
  serialized: string | null;
  screenshot: string | null;
}

export function dumpPtyBuffer(
  sessionId: string,
  bytes: Uint8Array,
  serialized: string | null,
  captureScreenshot: boolean,
): Promise<PtyDumpPaths> {
  // JSON-array IPC encoding is fine for the ~50KB ring buffer this is wired
  // to today; switch to Tauri raw IPC if this ever becomes an auto-dump path.
  return invoke("dump_pty_buffer", {
    sessionId,
    bytes: Array.from(bytes),
    serialized,
    captureScreenshot,
  });
}

// ── App Config ──────────────────────────────────────────────────

export function getAppConfig(): Promise<GlobalAppConfig> {
  return invoke("get_app_config");
}

export function saveAppConfig(config: GlobalAppConfig): Promise<void> {
  return invoke("save_app_config", { config });
}

export function getWhatsNew(): Promise<WhatsNewEntry[]> {
  return invoke<WhatsNewEntry[]>("get_whats_new");
}

export function markWhatsNewSeen(version: string): Promise<GlobalAppConfig> {
  return invoke<GlobalAppConfig>("mark_whats_new_seen", { version });
}

export function addRepo(path: string, mode: RepoMode): Promise<GlobalAppConfig> {
  return invoke("add_app_repo", { path, mode });
}

export function removeRepo(path: string): Promise<GlobalAppConfig> {
  return invoke("remove_app_repo", { path });
}

export function setActiveRepo(path: string): Promise<void> {
  return invoke("set_active_repo", { path });
}

export function setSelectedRepos(paths: string[]): Promise<GlobalAppConfig> {
  return invoke<GlobalAppConfig>("set_selected_repos", { paths });
}

export function setDisplayName(name: string | null): Promise<GlobalAppConfig> {
  return invoke<GlobalAppConfig>("set_display_name", { name });
}

export function setRepoColor(repoPath: string, color: string): Promise<GlobalAppConfig> {
  return invoke<GlobalAppConfig>("set_repo_color", { repoPath, color });
}

export function setRepoDisplayName(repoPath: string, name: string | null): Promise<GlobalAppConfig> {
  return invoke<GlobalAppConfig>("set_repo_display_name", { repoPath, name });
}

export function setRepoShortLabel(repoPath: string, label: string | null): Promise<GlobalAppConfig> {
  return invoke<GlobalAppConfig>("set_repo_short_label", { repoPath, label });
}

export function setWorktreeLabel(worktreePath: string, label: string | null): Promise<GlobalAppConfig> {
  return invoke<GlobalAppConfig>("set_worktree_label", { worktreePath, label });
}

export function setCommentChips(chips: string[]): Promise<GlobalAppConfig> {
  return invoke<GlobalAppConfig>("set_comment_chips", { chips });
}

// ── External Tools ─────────────────────────────────────────────

// ── Claude Session ─────────────────────────────────────────────

export function findClaudeSession(
  worktreePath: string,
  excludeIds: string[] = [],
): Promise<string | null> {
  return invoke("find_claude_session", { worktreePath, excludeIds });
}

// List every top-level Claude session UUID for a worktree path. Snapshotted at
// spawn time so the discovery loop can tell this tab's freshly created session
// apart from foreign/historical ones already sharing the cwd-keyed project dir.
export function listClaudeSessions(worktreePath: string): Promise<string[]> {
  return invoke("list_claude_sessions", { worktreePath });
}

export function openInEditor(
  path: string,
  editor: string,
  customPath?: string,
  line?: number,
  col?: number,
): Promise<void> {
  return invoke("open_in_editor", {
    path,
    editor,
    customPath: customPath ?? null,
    line: line ?? null,
    col: col ?? null,
  });
}

export function openInTerminal(
  path: string,
  terminal: string,
  customPath?: string,
): Promise<void> {
  return invoke("open_in_terminal", { path, terminal, customPath: customPath ?? null });
}

// ── Audio ───────────────────────────────────────────────────────

export function playSound(id: string): Promise<void> {
  return invoke("play_sound", { id });
}

// ── Dev server ──────────────────────────────────────────────────

/** Fire-and-forget `GET /` once the server on `port` accepts connections. */
export function warmUpServer(port: number): Promise<void> {
  return invoke("warm_up_server", { port });
}

// ── Clipboard ───────────────────────────────────────────────────

export function setClipboardText(text: string): Promise<void> {
  // Encode to bytes: string IPC args get UTF-8→MacRoman mojibaked by WKWebView
  // on Dock-launched (locale-less) builds; byte arrays cross as JSON numbers
  // and are immune. See set_clipboard_text in commands/clipboard.rs.
  return invoke("set_clipboard_text", { bytes: Array.from(new TextEncoder().encode(text)) });
}

// ── Notifications ───────────────────────────────────────────────

export function sendAppNotification(title: string, body: string, sound?: string): Promise<void> {
  return invoke<void>("send_app_notification", { title, body, sound });
}

export function notificationPermissionStatus(): Promise<"granted" | "denied" | "default"> {
  return invoke<"granted" | "denied" | "default">("notification_permission_status");
}

export function requestNotificationPermission(): Promise<boolean> {
  return invoke<boolean>("request_notification_permission");
}

// ── Badge ────────────────────────────────

/**
 * Set the OS dock/taskbar badge count. 0 clears the badge.
 * macOS + Linux only — no-op on other platforms (handled by Rust).
 */
export function setDockBadge(count: number): Promise<void> {
  return invoke("set_dock_badge", { count: Math.max(0, Math.floor(count)) });
}

/**
 * Mirror window attention into Rust so its polling loops (GitHub sync, the
 * shell-tab poller) can slow down while Alfredo is unfocused.
 * Fire-and-forget; called by stores/attentionStore on every landed flip.
 */
export function setAttention(focused: boolean): Promise<void> {
  return invoke("set_attention", { focused });
}

// ── App Detection ─────────────────────────────────────────────

export interface InstalledApp {
  id: string;
  name: string;
  category: string;
}

export function detectInstalledApps(): Promise<InstalledApp[]> {
  return invoke("detect_installed_apps");
}

export function openInApp(appId: string, path: string): Promise<void> {
  return invoke("open_in_app", { appId, path });
}

// ── Ask Alfredo ───────────────────────────────────────────────

export interface HelpHit {
  title: string;
  uiPath: string | null;
  keywords: string[];
  body: string;
  score: number;
}

export function searchAlfredoDocs(query: string, limit = 5): Promise<HelpHit[]> {
  return invoke<HelpHit[]>("search_alfredo_docs", { query, limit });
}

// ── Debug log bridge (frontend → alfredo.log) ─────────────────

export function debugLog(message: string): Promise<void> {
  return invoke("debug_log", { message });
}

// ── GIFs (Giphy) ───────────────────────────────────────────────

// gifs_available reflects a compile-time constant (whether a Giphy key was
// baked into the build), so one IPC round-trip answers it for the whole
// session — every composer toolbar mount shares this promise.
let gifsAvailablePromise: Promise<boolean> | null = null;

export function gifsAvailable(): Promise<boolean> {
  gifsAvailablePromise ??= invoke("gifs_available");
  return gifsAvailablePromise;
}

export function searchGifs(query: string): Promise<GifResult[]> {
  return invoke("search_gifs", { query });
}
