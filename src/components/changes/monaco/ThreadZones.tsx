import { createPortal } from "react-dom";
import type { PrComment } from "../../../types";
import type { HunkLineIndex } from "../../../services/monaco/hunkLines";
import { rowLineNumber, zoneOrdinal } from "../../../services/monaco/zonePlacement";
import type { PlacedGroup } from "../../../services/monaco/zonePlacement";
import { DiffCommentThread } from "../DiffCommentThread";
import { splitIntoThreads } from "../prCommentLookup";
import { OldLineLabel } from "./OldLineLabel";
import type { LineZone } from "./useLineZones";

// A line can have zones of more than one kind; the prefix keeps their keys apart.
const zoneKey = (group: PlacedGroup<PrComment>) => `thread:${group.key}`;

/**
 * The zone that holds one line's PR threads. It goes directly above the zone
 * of the same line's own comments: `zoneOrdinal` leaves the place before
 * each of its ordinals free for this.
 */
export function threadZone(group: PlacedGroup<PrComment>): LineZone {
  return {
    key: zoneKey(group),
    editor: group.editor,
    afterLineNumber: group.afterLineNumber,
    ordinal: zoneOrdinal(group) - 1,
  };
}

interface ThreadZonesProps {
  /** The file's PR comments, by the line each group is drawn under. */
  groups: PlacedGroup<PrComment>[];
  /** Each zone's element, by the zone's key (`useLineZones`). */
  zoneNodes: ReadonlyMap<string, HTMLElement>;
  hunkLines: HunkLineIndex;
  /** The lines whose threads are open, each by its row number (`rowLineNumber`). */
  expandedCommentLines: Set<number>;
  toggleCommentLine: (lineNumber: number) => void;
  onSendToClaude?: (comment: PrComment) => void;
  /** The repo the PR is in; with `prNumber`, what a reply or a resolve needs. */
  repoRoot: string;
  prNumber?: number;
}

/**
 * The PR review threads of a file drawn by Monaco, each line's in the zone
 * under that line. Threads on a deleted line that inline view draws inside a
 * block of deleted lines sit directly above the block, under the line's old
 * number.
 *
 * A thread keeps what is being typed in it for as long as its zone is there:
 * through every refresh of the diff and of the PR, but not through "Hide PR
 * comments", and not when the split / inline toggle moves an old-side line
 * from one editor to the other.
 */
export function ThreadZones({
  groups,
  zoneNodes,
  hunkLines,
  expandedCommentLines,
  toggleCommentLine,
  onSendToClaude,
  repoRoot,
  prNumber,
}: ThreadZonesProps) {
  return groups.map((group) => {
    const node = zoneNodes.get(zoneKey(group));
    if (!node) return null;
    // The same in inline and split view, so a thread stays open across the toggle.
    const commentLine = rowLineNumber(group, hunkLines);
    return createPortal(
      <>
        {group.oldLineLabel !== null && <OldLineLabel line={group.oldLineLabel} />}
        {splitIntoThreads(group.items).map((thread) => (
          <DiffCommentThread
            // Its first comment names a thread from one sync of the PR to the
            // next, as in the legacy renderer: replies come after it, and the
            // thread's own id is missing from a sync that could not fetch it.
            key={thread[0].id}
            comments={thread}
            expanded={expandedCommentLines.has(commentLine)}
            onToggle={() => toggleCommentLine(commentLine)}
            onSendToClaude={onSendToClaude}
            repoPath={repoRoot}
            prNumber={prNumber}
          />
        ))}
      </>,
      node,
      group.key,
    );
  });
}
