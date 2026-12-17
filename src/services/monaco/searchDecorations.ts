import type { DiffFile, DiffViewMode } from "../../types";
import type { SurfaceKind } from "./decorations";
import type { DeletedBlock, HunkLineIndex } from "./hunkLines";
import type { ZoneEditor } from "./zonePlacement";

/** One occurrence of the query. Lines and columns count from 1, as Monaco's
 *  do; `endColumn` is the column after the occurrence's last character. */
export interface SearchRange {
  editor: ZoneEditor;
  lineNumber: number;
  startColumn: number;
  endColumn: number;
  /** On the line of the active match. */
  active: boolean;
}

/** A block of deleted lines that holds a hit. */
export interface DeletedBlockHits {
  block: DeletedBlock;
  /** Old-side numbers of the block's lines that hold a hit, top down. */
  hitOldLines: number[];
  /** The one of them the active match is on; `null` when it is on none. */
  activeOldLine: number | null;
}

export interface SearchPlan {
  ranges: SearchRange[];
  /** Inline view of a changed file only: the blocks of deleted lines that
   *  hold a hit, from the top of the file down. */
  deletedBlocks: DeletedBlockHits[];
  /** Where the active match is; `null` when it is in another file. */
  reveal: { editor: ZoneEditor; lineNumber: number } | { block: DeletedBlock } | null;
}

const BYTE_ORDER_MARK = 0xfeff;

/**
 * Where the search bar's matches in one file are drawn in the Monaco diff.
 *
 * Which lines match, how many, and in what order is the search bar's own
 * count (`useDiffSearch`): a hunk line matches when it holds the query,
 * whatever the case of either. This only places them. A line is searched
 * without its `+` / `-` / space, which the editors do not show, and every
 * occurrence in it gets a range (the next one is looked for after the end of
 * the one before, as the legacy highlight does). A line that matches only
 * with its prefix counted draws nothing.
 *
 * An added or context line is on the new side's editor at its new number. A
 * deleted line is on the old side's editor at its old number, where the old
 * side has one: split view, and a deleted file's one editor. Inline view of a
 * changed file draws deleted lines as blocks inside the new side's editor,
 * where nothing can be highlighted: the block is listed instead, with its
 * lines that hold a hit.
 *
 * `active` is the match the reader is on, by hunk and line as the search bar
 * numbers them, or `null` when it is in another file. Its line is where to
 * `reveal`, even when nothing on the line can be drawn.
 */
export function planSearch(
  file: DiffFile,
  index: HunkLineIndex,
  query: string,
  active: { hunkIndex: number; lineIndex: number } | null,
  surfaceKind: SurfaceKind,
  viewMode: DiffViewMode,
): SearchPlan {
  const plan: SearchPlan = { ranges: [], deletedBlocks: [], reveal: null };
  if (!query) return plan;
  const needle = query.toLowerCase();
  const deletionsAreBlocks = surfaceKind === "diff" && viewMode === "inline";
  // The hunks' deleted lines come in the order of `index.deletedBlocks`, so
  // the block a deleted line is in is this one or one further on.
  let blockAt = 0;

  file.hunks.forEach((hunk, hunkIndex) => {
    hunk.lines.forEach((line, lineIndex) => {
      const isActive = active !== null && active.hunkIndex === hunkIndex && active.lineIndex === lineIndex;
      const isDeletion = line.lineType === "deletion";
      const lineNumber = isDeletion ? line.oldLineNumber! : line.newLineNumber!;
      // A Monaco model keeps a leading byte order mark out of its first line.
      const hasMark = lineNumber === 1 && line.content.charCodeAt(1) === BYTE_ORDER_MARK;
      const text = line.content.slice(hasMark ? 2 : 1).toLowerCase();
      const firstHit = text.indexOf(needle);

      if (isDeletion && deletionsAreBlocks) {
        if (!isActive && firstHit === -1) return;
        while (index.deletedBlocks[blockAt].lastOldLine < lineNumber) blockAt++;
        const block = index.deletedBlocks[blockAt];
        if (isActive) plan.reveal = { block };
        if (firstHit === -1) return;
        let hits = plan.deletedBlocks[plan.deletedBlocks.length - 1];
        if (hits?.block !== block) {
          hits = { block, hitOldLines: [], activeOldLine: null };
          plan.deletedBlocks.push(hits);
        }
        hits.hitOldLines.push(lineNumber);
        if (isActive) hits.activeOldLine = lineNumber;
        return;
      }

      const editor: ZoneEditor = isDeletion ? "original" : "modified";
      if (isActive) plan.reveal = { editor, lineNumber };
      for (let at = firstHit; at !== -1; at = text.indexOf(needle, at + needle.length)) {
        plan.ranges.push({
          editor,
          lineNumber,
          startColumn: at + 1,
          endColumn: at + needle.length + 1,
          active: isActive,
        });
      }
    });
  });
  return plan;
}
