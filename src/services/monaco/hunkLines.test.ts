import { describe, expect, it } from "vitest";
import type { DiffFile, DiffHunk, DiffLine } from "../../types";
import { buildHunkLineIndex, deletedBlockFor } from "./hunkLines";

const ctx = (oldLine: number, newLine: number): DiffLine => ({
  lineType: "context",
  content: " same",
  oldLineNumber: oldLine,
  newLineNumber: newLine,
});
const del = (oldLine: number): DiffLine => ({
  lineType: "deletion",
  content: "-old",
  oldLineNumber: oldLine,
  newLineNumber: null,
});
const add = (newLine: number): DiffLine => ({
  lineType: "addition",
  content: "+new",
  oldLineNumber: null,
  newLineNumber: newLine,
});

function hunk(oldStart: number, newStart: number, lines: DiffLine[]): DiffHunk {
  return { header: `@@ -${oldStart} +${newStart} @@`, oldStart, newStart, lines };
}

function fileWith(hunks: DiffHunk[], status: DiffFile["status"] = "modified"): DiffFile {
  return { path: "src/a.ts", status, additions: 0, deletions: 0, hunks };
}

// Two old lines replaced by one new line, with a context line on each side.
const replacement = fileWith([hunk(10, 10, [ctx(10, 10), del(11), del(12), add(11), ctx(13, 12)])]);

describe("buildHunkLineIndex", () => {
  it("lists the new-side lines of a hunk: context and additions", () => {
    expect(buildHunkLineIndex(replacement).newLines).toEqual(new Set([10, 11, 12]));
  });

  it("lists the old-side lines of a hunk's deletions", () => {
    expect(buildHunkLineIndex(replacement).deletedOldLines).toEqual(new Set([11, 12]));
  });

  it("maps a context line's old number to its new number", () => {
    expect(buildHunkLineIndex(replacement).contextNewLineForOld).toEqual(new Map([[10, 10], [13, 12]]));
  });

  it("groups deletions that follow each other into one block, under the new-side line above them", () => {
    expect(buildHunkLineIndex(replacement).deletedBlocks).toEqual([
      { firstOldLine: 11, lastOldLine: 12, afterNewLine: 10 },
    ]);
  });

  it("puts a deletion at the very top of the file after line 0", () => {
    const file = fileWith([hunk(1, 1, [del(1), ctx(2, 1), ctx(3, 2)])]);
    expect(buildHunkLineIndex(file).deletedBlocks).toEqual([
      { firstOldLine: 1, lastOldLine: 1, afterNewLine: 0 },
    ]);
  });

  it("makes two blocks of deletions with a context line between them", () => {
    const file = fileWith([hunk(5, 5, [ctx(5, 5), del(6), ctx(7, 6), del(8), del(9), ctx(10, 7)])]);
    expect(buildHunkLineIndex(file).deletedBlocks).toEqual([
      { firstOldLine: 6, lastOldLine: 6, afterNewLine: 5 },
      { firstOldLine: 8, lastOldLine: 9, afterNewLine: 6 },
    ]);
  });

  it("keeps the deletions of two hunks in separate blocks", () => {
    const file = fileWith([
      hunk(5, 5, [ctx(5, 5), del(6)]),
      hunk(20, 19, [del(20), ctx(21, 19)]),
    ]);
    expect(buildHunkLineIndex(file).deletedBlocks).toEqual([
      { firstOldLine: 6, lastOldLine: 6, afterNewLine: 5 },
      { firstOldLine: 20, lastOldLine: 20, afterNewLine: 18 },
    ]);
  });

  it("puts a hunk of deletions only after the new-side line the hunk names", () => {
    // `@@ -6,2 +5,0 @@`: with no new-side lines, git gives the line the
    // deletions follow as the hunk's new start.
    const file = fileWith([hunk(6, 5, [del(6), del(7)])]);
    expect(buildHunkLineIndex(file).deletedBlocks).toEqual([
      { firstOldLine: 6, lastOldLine: 7, afterNewLine: 5 },
    ]);
  });

  it("makes one block of a deleted file, after line 0", () => {
    const file = fileWith([hunk(1, 0, [del(1), del(2), del(3)])], "deleted");
    const index = buildHunkLineIndex(file);
    expect(index.deletedBlocks).toEqual([{ firstOldLine: 1, lastOldLine: 3, afterNewLine: 0 }]);
    expect(index.deletedOldLines).toEqual(new Set([1, 2, 3]));
    expect(index.newLines).toEqual(new Set());
  });

  it("lists every line of an added file as a new-side line", () => {
    const file = fileWith([hunk(0, 1, [add(1), add(2), add(3)])], "added");
    const index = buildHunkLineIndex(file);
    expect(index.newLines).toEqual(new Set([1, 2, 3]));
    expect(index.deletedOldLines).toEqual(new Set());
    expect(index.deletedBlocks).toEqual([]);
  });

  it("is empty for a file with no hunks", () => {
    const index = buildHunkLineIndex(fileWith([]));
    expect(index.newLines).toEqual(new Set());
    expect(index.deletedOldLines).toEqual(new Set());
    expect(index.contextNewLineForOld).toEqual(new Map());
    expect(index.deletedBlocks).toEqual([]);
  });
});

describe("deletedBlockFor", () => {
  const index = buildHunkLineIndex(replacement);

  it("finds the block a deleted old line is in", () => {
    expect(deletedBlockFor(index, 12)).toEqual({ firstOldLine: 11, lastOldLine: 12, afterNewLine: 10 });
  });

  it("finds nothing for an old line that was not deleted", () => {
    expect(deletedBlockFor(index, 99)).toBeNull();
    expect(deletedBlockFor(index, 10)).toBeNull();
  });
});
