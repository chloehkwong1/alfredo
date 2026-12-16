import { mockIPC, mockWindows } from "@tauri-apps/api/mocks";
import type {
  AppConfig,
  CommitInfo,
  DiffFile,
  DiffHunk,
  DiffLine,
  FileLine,
  GlobalAppConfig,
  PrComment,
  Session,
} from "../types";
import { HARNESS_GIT_USER, HARNESS_PR_AUTHOR, newSideLines } from "./fixtures";
import type { FixtureCommit, FixtureFile, Scenario } from "./fixtures";

/**
 * Stands in for the Rust backend on the diff harness page: answers the diff
 * tab's `invoke` calls from a fixture scenario, in the shapes
 * `src-tauri/src/commands/diff.rs` sends, and the calls a PR thread makes:
 * a reply, a resolve, and the agent session "Send to Claude" writes to.
 */

export interface RecordedInvoke {
  cmd: string;
  args: unknown;
}

export interface MockBackend {
  /** Changes that file's text and hunks, so the next poll returns different content. */
  mutateFile: (path: string) => void;
  /** The most recent calls, oldest first. */
  lastInvokes: RecordedInvoke[];
}

const CONTEXT_LINES = 3;
const RECORDED_INVOKES_LIMIT = 500;

// The app does not fetch a PR's comments again after a reply or a resolve:
// the backend starts a GitHub sync, and the comments arrive a moment later
// with its next `github:pr-update`. This is that moment.
const PR_SYNC_DELAY_MS = 250;

const APP_CONFIG: GlobalAppConfig = {
  repos: [],
  activeRepo: null,
  theme: null,
  notifications: null,
  selectedRepos: [],
  displayName: null,
  repoColors: {},
  repoDisplayNames: {},
  repoShortLabels: {},
  worktreeLabels: {},
  preferredEditor: "vscode",
  customEditorPath: null,
  preferredTerminal: "terminal",
  customTerminalPath: null,
};

/** `-12,7` in a hunk header; git leaves the count out when it is 1. */
function headerRange(start: number, count: number): string {
  return count === 1 ? `${start}` : `${start},${count}`;
}

/** Hunks with three lines of context; changes whose context would touch share one. */
function hunksOf(file: FixtureFile): DiffHunk[] {
  const { originalLines, edits } = file;
  const hunks: DiffHunk[] = [];
  let shift = 0; // new line number minus old line number, ahead of the next edit
  let first = 0;
  while (first < edits.length) {
    let last = first;
    while (
      last + 1 < edits.length &&
      edits[last + 1].at - (edits[last].at + edits[last].remove) <= 2 * CONTEXT_LINES
    ) {
      last++;
    }

    const firstOldLine = Math.max(1, edits[first].at - CONTEXT_LINES);
    const lastOldLine = Math.min(originalLines.length, edits[last].at + edits[last].remove - 1 + CONTEXT_LINES);
    const firstNewLine = firstOldLine + shift;
    let oldLine = firstOldLine;
    let newLine = firstNewLine;
    const lines: DiffLine[] = [];
    const contextUpTo = (end: number) => {
      for (; oldLine < end; oldLine++, newLine++) {
        lines.push({
          lineType: "context",
          content: ` ${originalLines[oldLine - 1]}`,
          oldLineNumber: oldLine,
          newLineNumber: newLine,
        });
      }
    };

    for (const edit of edits.slice(first, last + 1)) {
      contextUpTo(edit.at);
      for (let removed = 0; removed < edit.remove; removed++, oldLine++) {
        lines.push({
          lineType: "deletion",
          content: `-${originalLines[oldLine - 1]}`,
          oldLineNumber: oldLine,
          newLineNumber: null,
        });
      }
      for (const text of edit.insert) {
        lines.push({ lineType: "addition", content: `+${text}`, oldLineNumber: null, newLineNumber: newLine });
        newLine++;
      }
      shift += edit.insert.length - edit.remove;
    }
    contextUpTo(lastOldLine + 1);

    // A side with no lines in the hunk starts on the line before, as in git.
    const oldCount = oldLine - firstOldLine;
    const newCount = newLine - firstNewLine;
    const oldStart = oldCount === 0 ? firstOldLine - 1 : firstOldLine;
    const newStart = newCount === 0 ? firstNewLine - 1 : firstNewLine;
    hunks.push({
      header: `@@ -${headerRange(oldStart, oldCount)} +${headerRange(newStart, newCount)} @@`,
      oldStart,
      newStart,
      lines,
    });
    first = last + 1;
  }
  return hunks;
}

/** A stand-in blob id: forty hex characters that change with the text. */
function fakeBlobOid(text: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    hash = Math.imul(hash ^ text.charCodeAt(i), 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, "0").repeat(5);
}

/** Blob ids handed out for oversized sides, and the text each stands for. */
type Blobs = Map<string, string>;

/** One side as the diff list carries it: its text, or for an oversized side a
 *  blob id to fetch the text by. */
function listedSide(
  text: string | null,
  oversized: boolean,
  blobs: Blobs,
): { content: string | null; oversized: { blobOid: string } | null } {
  if (text === null || !oversized) return { content: text, oversized: null };
  const blobOid = fakeBlobOid(text);
  blobs.set(blobOid, text);
  return { content: null, oversized: { blobOid } };
}

function toDiffFile(file: FixtureFile, blobs: Blobs): DiffFile {
  const entry = { path: file.path, oldPath: file.oldPath, status: file.status, truncated: false };
  if (file.binary) {
    return { ...entry, additions: 0, deletions: 0, hunks: [], originalContent: null, modifiedContent: null };
  }
  const sendsNoText = (side: "original" | "modified") => file.sidesWithoutText?.includes(side) ?? false;
  const isOversized = (side: "original" | "modified") => file.oversizedSides?.includes(side) ?? false;
  const original = listedSide(
    file.status === "added" || sendsNoText("original") ? null : file.originalLines.join(""),
    isOversized("original"),
    blobs,
  );
  const modified = listedSide(
    file.status === "deleted" || sendsNoText("modified") ? null : newSideLines(file).join(""),
    isOversized("modified"),
    blobs,
  );
  return {
    ...entry,
    additions: file.edits.reduce((sum, edit) => sum + edit.insert.length, 0),
    deletions: file.edits.reduce((sum, edit) => sum + edit.remove, 0),
    hunks: hunksOf(file),
    originalContent: original.content,
    modifiedContent: modified.content,
    originalOversized: original.oversized,
    modifiedOversized: modified.oversized,
  };
}

function lineEndingOf(file: FixtureFile): string {
  const sample = file.originalLines[0] ?? file.edits[0]?.insert[0] ?? "\n";
  return sample.endsWith("\r\n") ? "\r\n" : "\n";
}

/**
 * `onPrCommentsSynced` is given the PR's comments a moment after a reply or a
 * resolve changed them, as the app's GitHub sync would deliver them.
 */
export function installMockBackend(
  scenario: Scenario,
  onPrCommentsSynced: (comments: PrComment[]) => void,
): MockBackend {
  const allCommits: FixtureCommit[] = [...scenario.commits, ...scenario.upstreamCommits];
  const lastInvokes: RecordedInvoke[] = [];
  const blobs: Blobs = new Map();
  let mutations = 0;
  let prComments = scenario.prComments;
  const ptySessions: Session[] = [];

  const syncPrComments = (next: PrComment[]) => {
    prComments = next;
    window.setTimeout(() => onPrCommentsSynced(prComments), PR_SYNC_DELAY_MS);
  };

  /** A reply goes to a thread's first comment, as on GitHub; any other id is refused. */
  const replyToPrComment = (args: Record<string, unknown>) => {
    const root = prComments.find((comment) => comment.id === args.commentId && comment.inReplyToId === null);
    if (!root) throw new Error(`failed to reply to comment: no top-level comment ${String(args.commentId)}`);
    const at = new Date().toISOString();
    const id = Math.max(...prComments.map((comment) => comment.id)) + 1;
    syncPrComments([...prComments, {
      ...root,
      id,
      author: HARNESS_PR_AUTHOR,
      body: args.body as string,
      inReplyToId: root.id,
      createdAt: at,
      updatedAt: at,
      htmlUrl: root.htmlUrl.replace(/\d+$/, String(id)),
    }]);
  };

  const setPrThreadResolved = (args: Record<string, unknown>) => {
    if (!prComments.some((comment) => comment.threadId === args.threadId)) {
      throw new Error(`resolve thread failed: no thread ${String(args.threadId)}`);
    }
    syncPrComments(prComments.map((comment) =>
      comment.threadId === args.threadId ? { ...comment, resolved: args.resolved as boolean } : comment));
  };

  /** The session "Send to Claude" starts when the worktree has no agent tab. */
  const spawnPty = (args: Record<string, unknown>): string => {
    const session: Session = {
      id: `harness-pty-${ptySessions.length + 1}`,
      worktreeId: args.worktreeId as string,
      worktreePath: args.worktreePath as string,
      command: args.mode as string,
      status: "running",
      sessionType: args.sessionType as Session["sessionType"],
    };
    ptySessions.push(session);
    return session.id;
  };

  const filesAt = (commitHash: unknown): FixtureFile[] =>
    typeof commitHash === "string"
      ? allCommits.find((commit) => commit.info.hash === commitHash)?.files ?? []
      : scenario.files;

  /** The file as `get_file_lines` / `get_file_content` read it: its new side. */
  const textLinesOf = (args: Record<string, unknown>): string[] => {
    const file = filesAt(args.commitHash).find((candidate) => candidate.path === args.filePath);
    return file ? newSideLines(file).map((line) => line.replace(/\r?\n$/, "")) : [];
  };

  const answer = (cmd: string, args: Record<string, unknown>): unknown => {
    switch (cmd) {
      case "get_diff":
        return scenario.files.map((file) => toDiffFile(file, blobs));
      case "get_uncommitted_diff":
        // The fixture branch has a clean working tree.
        return [];
      case "get_commits":
        return scenario.commits.map((commit): CommitInfo => commit.info);
      case "get_full_commits":
        return allCommits
          .slice(0, typeof args.limit === "number" ? args.limit : undefined)
          .map((commit): CommitInfo => commit.info);
      case "get_diff_for_commit":
        return filesAt(args.commitHash).map((file) => toDiffFile(file, blobs));
      case "get_oversized_diff_content":
        // The fixture working tree is clean, so every oversized side is a blob
        // a diff above already handed out.
        return blobs.get(args.blobOid as string) ?? null;
      case "get_file_lines": {
        const start = args.startLine as number;
        const end = args.endLine as number;
        return textLinesOf(args)
          .slice(start - 1, end)
          .map((line, index): FileLine => ({ lineNumber: start + index, content: ` ${line}` }));
      }
      case "get_file_content":
        return textLinesOf(args).join("\n");
      case "get_git_user":
        return HARNESS_GIT_USER;
      case "get_app_config":
        return APP_CONFIG;
      case "gifs_available":
        return false;
      case "reply_to_pr_comment":
        return replyToPrComment(args);
      case "set_pr_thread_resolved":
        return setPrThreadResolved(args);
      case "get_config":
        return {
          repoPath: args.repoPath as string,
          githubToken: null,
          linearApiKey: null,
          branchMode: false,
        } satisfies AppConfig;
      case "list_claude_sessions":
        // No conversation has been held in the fixture worktree.
        return [];
      case "spawn_pty":
        return spawnPty(args);
      case "write_pty":
        return null;
      case "list_sessions":
        return ptySessions;
      default:
        console.warn("[harness] unhandled invoke", cmd);
        return null;
    }
  };

  mockWindows("main");
  mockIPC(
    (cmd, payload) => {
      lastInvokes.push({ cmd, args: payload });
      if (lastInvokes.length > RECORDED_INVOKES_LIMIT) lastInvokes.shift();
      return answer(cmd, (payload ?? {}) as Record<string, unknown>);
    },
    // `listen` / `emit` resolve inside the mock instead of reaching `answer`.
    { shouldMockEvents: true },
  );

  return {
    lastInvokes,
    mutateFile(path) {
      // A file can sit in the branch diff and in a commit; change every copy once.
      const copies = new Set(
        [scenario.files, ...allCommits.map((commit) => commit.files)]
          .flat()
          .filter((file) => file.path === path && file.status !== "deleted" && file.edits.length > 0),
      );
      if (copies.size === 0) {
        console.warn("[harness] mutateFile: no text file with a new side at", path);
        return;
      }
      mutations += 1;
      for (const file of copies) {
        const [firstEdit, ...rest] = file.edits;
        const added = `harness mutation ${mutations}${lineEndingOf(file)}`;
        file.edits = [{ ...firstEdit, insert: [added, ...firstEdit.insert] }, ...rest];
      }
    },
  };
}
