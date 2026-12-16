import type { DiffFile } from "../../types";

/** A run of deletion lines that follow each other in a hunk. */
export interface DeletedBlock {
  firstOldLine: number;
  lastOldLine: number;
  /** The new-side line directly above the run; 0 at the top of the file. */
  afterNewLine: number;
}

/**
 * Which lines of a file are part of its git hunks. Only these take a comment:
 * a line the reader reveals around a hunk is not one of them.
 */
export interface HunkLineIndex {
  /** New-side numbers of the context and addition lines in hunks. */
  newLines: ReadonlySet<number>;
  /** Old-side numbers of the deletion lines. */
  deletedOldLines: ReadonlySet<number>;
  /** Old number → new number, for context lines. */
  contextNewLineForOld: ReadonlyMap<number, number>;
  /** The deletion runs, each as long as it can be, from the top of the file down. */
  deletedBlocks: readonly DeletedBlock[];
}

export function buildHunkLineIndex(file: DiffFile): HunkLineIndex {
  const newLines = new Set<number>();
  const deletedOldLines = new Set<number>();
  const contextNewLineForOld = new Map<number, number>();
  const deletedBlocks: DeletedBlock[] = [];

  for (const hunk of file.hunks) {
    // The new-side line above the hunk's first line. A hunk with no new-side
    // line gives as its start the line its deletions follow (0 for a deleted file).
    const firstNewLine = hunk.lines.find((line) => line.newLineNumber != null)?.newLineNumber;
    let newLineAbove = firstNewLine != null ? firstNewLine - 1 : hunk.newStart;
    let block: DeletedBlock | null = null;

    for (const line of hunk.lines) {
      if (line.lineType === "deletion") {
        const oldLine = line.oldLineNumber!;
        deletedOldLines.add(oldLine);
        if (block) {
          block.lastOldLine = oldLine;
        } else {
          block = { firstOldLine: oldLine, lastOldLine: oldLine, afterNewLine: newLineAbove };
          deletedBlocks.push(block);
        }
        continue;
      }
      const newLine = line.newLineNumber!;
      newLines.add(newLine);
      if (line.lineType === "context") contextNewLineForOld.set(line.oldLineNumber!, newLine);
      newLineAbove = newLine;
      block = null;
    }
  }

  return { newLines, deletedOldLines, contextNewLineForOld, deletedBlocks };
}

/** The block a deleted old-side line is in, or `null` when the line was not deleted. */
export function deletedBlockFor(index: HunkLineIndex, oldLine: number): DeletedBlock | null {
  return index.deletedBlocks.find(
    (block) => block.firstOldLine <= oldLine && oldLine <= block.lastOldLine,
  ) ?? null;
}
