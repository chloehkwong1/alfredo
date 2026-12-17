import { describe, expect, it } from "vitest";
import type { DiffFile, DiffHunk, DiffLine } from "../../types";
import type { SurfaceKind } from "./decorations";
import { buildHunkLineIndex } from "./hunkLines";
import { planSearch } from "./searchDecorations";
import type { SearchPlan } from "./searchDecorations";

// Hunk lines as the backend sends them: the diff prefix, the text, and the
// line break the file has there.
const ctx = (oldLine: number, newLine: number, text: string): DiffLine => ({
  lineType: "context",
  content: ` ${text}\n`,
  oldLineNumber: oldLine,
  newLineNumber: newLine,
});
const del = (oldLine: number, text: string): DiffLine => ({
  lineType: "deletion",
  content: `-${text}\n`,
  oldLineNumber: oldLine,
  newLineNumber: null,
});
const add = (newLine: number, text: string): DiffLine => ({
  lineType: "addition",
  content: `+${text}\n`,
  oldLineNumber: null,
  newLineNumber: newLine,
});

function hunk(oldStart: number, newStart: number, lines: DiffLine[]): DiffHunk {
  return { header: `@@ -${oldStart} +${newStart} @@`, oldStart, newStart, lines };
}

function fileWith(hunks: DiffHunk[], status: DiffFile["status"] = "modified"): DiffFile {
  return { path: "src/a.ts", status, additions: 0, deletions: 0, hunks };
}

type Active = { hunkIndex: number; lineIndex: number } | null;

function plan(
  file: DiffFile,
  query: string,
  options: {
    active?: Active;
    surfaceKind?: SurfaceKind;
    viewMode?: "inline" | "side-by-side";
  } = {},
): SearchPlan {
  return planSearch(
    file,
    buildHunkLineIndex(file),
    query,
    options.active ?? null,
    options.surfaceKind ?? "diff",
    options.viewMode ?? "side-by-side",
  );
}

// Old lines 11 and 12 replaced by new line 11, with a context line on each side.
const replacement = fileWith([hunk(10, 10, [
  ctx(10, 10, "const total = 1;"),
  del(11, "return oldTotal;"),
  del(12, "// done"),
  add(11, "return newTotal + Total;"),
  ctx(13, 12, "}"),
])]);

describe("planSearch", () => {
  it("gives every occurrence in an added line its own range, by column", () => {
    const file = fileWith([hunk(1, 1, [add(1, "foo = foo2;")])], "added");
    expect(plan(file, "foo", { surfaceKind: "modified-only" }).ranges).toEqual([
      { editor: "modified", lineNumber: 1, startColumn: 1, endColumn: 4, active: false },
      { editor: "modified", lineNumber: 1, startColumn: 7, endColumn: 10, active: false },
    ]);
  });

  it("matches whatever the case of the query or of the line", () => {
    expect(plan(replacement, "TOTAL").ranges).toEqual([
      { editor: "modified", lineNumber: 10, startColumn: 7, endColumn: 12, active: false },
      { editor: "original", lineNumber: 11, startColumn: 11, endColumn: 16, active: false },
      { editor: "modified", lineNumber: 11, startColumn: 11, endColumn: 16, active: false },
      { editor: "modified", lineNumber: 11, startColumn: 19, endColumn: 24, active: false },
    ]);
  });

  it("puts a hit on a context line on the new side, at the line's new number", () => {
    expect(plan(replacement, "}").ranges).toEqual([
      { editor: "modified", lineNumber: 12, startColumn: 1, endColumn: 2, active: false },
    ]);
  });

  it("counts occurrences that overlap once, as the legacy highlight does", () => {
    const file = fileWith([hunk(1, 1, [add(1, "aaaaa")])]);
    expect(plan(file, "aa").ranges.map((range) => [range.startColumn, range.endColumn])).toEqual([[1, 3], [3, 5]]);
  });

  it("takes no column for a carriage return at the end of a line", () => {
    const line: DiffLine = { lineType: "addition", content: "+foo\r", oldLineNumber: null, newLineNumber: 3 };
    const crlf: DiffLine = { lineType: "addition", content: "+a foo\r\n", oldLineNumber: null, newLineNumber: 4 };
    expect(plan(fileWith([hunk(3, 3, [line, crlf])]), "foo").ranges).toEqual([
      { editor: "modified", lineNumber: 3, startColumn: 1, endColumn: 4, active: false },
      { editor: "modified", lineNumber: 4, startColumn: 3, endColumn: 6, active: false },
    ]);
  });

  it("finds a hit at the end of a last line that has no line break", () => {
    const last: DiffLine = { lineType: "addition", content: "+the end", oldLineNumber: null, newLineNumber: 9 };
    expect(plan(fileWith([hunk(9, 9, [last])]), "end").ranges).toEqual([
      { editor: "modified", lineNumber: 9, startColumn: 5, endColumn: 8, active: false },
    ]);
  });

  it("leaves the byte order mark out of the first line's columns, as a Monaco model does", () => {
    const first: DiffLine = { lineType: "addition", content: "+﻿foo\n", oldLineNumber: null, newLineNumber: 1 };
    expect(plan(fileWith([hunk(1, 1, [first])]), "foo").ranges).toEqual([
      { editor: "modified", lineNumber: 1, startColumn: 1, endColumn: 4, active: false },
    ]);
  });

  it("plans nothing for an empty query", () => {
    expect(plan(replacement, "", { active: { hunkIndex: 0, lineIndex: 0 } })).toEqual({
      ranges: [],
      deletedBlocks: [],
      reveal: null,
    });
  });

  it("draws nothing for a query that only matches a line's diff prefix", () => {
    const found = plan(replacement, "+return", { viewMode: "inline" });
    expect(found.ranges).toEqual([]);
    expect(found.deletedBlocks).toEqual([]);
  });

  describe("the active match", () => {
    it("marks every range on its line and is where to reveal", () => {
      const found = plan(replacement, "total", { active: { hunkIndex: 0, lineIndex: 3 } });
      expect(found.ranges.map((range) => [range.editor, range.lineNumber, range.active])).toEqual([
        ["modified", 10, false],
        ["original", 11, false],
        ["modified", 11, true],
        ["modified", 11, true],
      ]);
      expect(found.reveal).toEqual({ editor: "modified", lineNumber: 11 });
    });

    it("is revealed even when nothing on its line can be drawn", () => {
      // "+return" is a match for the search bar: it counts the prefix.
      const found = plan(replacement, "+return", { active: { hunkIndex: 0, lineIndex: 3 } });
      expect(found.ranges).toEqual([]);
      expect(found.reveal).toEqual({ editor: "modified", lineNumber: 11 });
    });

    it("is nowhere when it is in another file", () => {
      expect(plan(replacement, "total").reveal).toBeNull();
    });
  });

  describe("a hit on a deleted line", () => {
    it("is a range on the old side in split view", () => {
      const found = plan(replacement, "done", { active: { hunkIndex: 0, lineIndex: 2 } });
      expect(found.ranges).toEqual([
        { editor: "original", lineNumber: 12, startColumn: 4, endColumn: 8, active: true },
      ]);
      expect(found.deletedBlocks).toEqual([]);
      expect(found.reveal).toEqual({ editor: "original", lineNumber: 12 });
    });

    it("is listed with the block of deleted lines it is in, in inline view", () => {
      const found = plan(replacement, "done", { viewMode: "inline", active: { hunkIndex: 0, lineIndex: 2 } });
      const block = { firstOldLine: 11, lastOldLine: 12, afterNewLine: 10 };
      expect(found.ranges).toEqual([]);
      expect(found.deletedBlocks).toEqual([{ block, hitOldLines: [12], activeOldLine: 12 }]);
      expect(found.reveal).toEqual({ block });
    });

    it("lists a block once with every line that holds a hit, and only blocks with a hit", () => {
      const file = fileWith([
        hunk(1, 1, [del(1, "foo one"), del(2, "foo two"), ctx(3, 1, "keep")]),
        hunk(20, 18, [del(20, "nothing here"), ctx(21, 18, "keep"), del(22, "foo three")]),
      ]);
      const found = plan(file, "foo", { viewMode: "inline", active: { hunkIndex: 1, lineIndex: 2 } });
      expect(found.deletedBlocks).toEqual([
        { block: { firstOldLine: 1, lastOldLine: 2, afterNewLine: 0 }, hitOldLines: [1, 2], activeOldLine: null },
        { block: { firstOldLine: 22, lastOldLine: 22, afterNewLine: 18 }, hitOldLines: [22], activeOldLine: 22 },
      ]);
    });

    it("names the line of a block the active match is on, which moves with the match", () => {
      const file = fileWith([hunk(1, 1, [del(1, "foo one"), del(2, "bar"), del(3, "foo three"), ctx(4, 1, "keep")])]);
      const block = { firstOldLine: 1, lastOldLine: 3, afterNewLine: 0 };
      const onFirst = plan(file, "foo", { viewMode: "inline", active: { hunkIndex: 0, lineIndex: 0 } });
      const onLast = plan(file, "foo", { viewMode: "inline", active: { hunkIndex: 0, lineIndex: 2 } });
      expect(onFirst.deletedBlocks).toEqual([{ block, hitOldLines: [1, 3], activeOldLine: 1 }]);
      expect(onLast.deletedBlocks).toEqual([{ block, hitOldLines: [1, 3], activeOldLine: 3 }]);
      expect(onLast.reveal).toEqual({ block });
    });

    it("is revealed by its block when it only matches with the line's diff prefix, in inline view", () => {
      const found = plan(replacement, "-return", { viewMode: "inline", active: { hunkIndex: 0, lineIndex: 1 } });
      expect(found.deletedBlocks).toEqual([]);
      expect(found.reveal).toEqual({ block: { firstOldLine: 11, lastOldLine: 12, afterNewLine: 10 } });
    });

    it("still draws the hits on the lines around the block, in inline view", () => {
      expect(plan(replacement, "total", { viewMode: "inline" }).ranges).toEqual([
        { editor: "modified", lineNumber: 10, startColumn: 7, endColumn: 12, active: false },
        { editor: "modified", lineNumber: 11, startColumn: 11, endColumn: 16, active: false },
        { editor: "modified", lineNumber: 11, startColumn: 19, endColumn: 24, active: false },
      ]);
    });
  });

  describe("a file with one side", () => {
    const deleted = fileWith([hunk(1, 0, [del(1, "first"), del(2, "second foo")])], "deleted");
    const added = fileWith([hunk(0, 1, [add(1, "first"), add(2, "second foo")])], "added");

    it.each(["inline", "side-by-side"] as const)(
      "draws a deleted file's hits in its one editor, the old side's, in %s view",
      (viewMode) => {
        const found = plan(deleted, "foo", {
          surfaceKind: "original-only",
          viewMode,
          active: { hunkIndex: 0, lineIndex: 1 },
        });
        expect(found.ranges).toEqual([
          { editor: "original", lineNumber: 2, startColumn: 8, endColumn: 11, active: true },
        ]);
        expect(found.deletedBlocks).toEqual([]);
        expect(found.reveal).toEqual({ editor: "original", lineNumber: 2 });
      },
    );

    it.each(["inline", "side-by-side"] as const)(
      "draws an added file's hits in its one editor, the new side's, in %s view",
      (viewMode) => {
        const found = plan(added, "foo", {
          surfaceKind: "modified-only",
          viewMode,
          active: { hunkIndex: 0, lineIndex: 1 },
        });
        expect(found.ranges).toEqual([
          { editor: "modified", lineNumber: 2, startColumn: 8, endColumn: 11, active: true },
        ]);
        expect(found.deletedBlocks).toEqual([]);
        expect(found.reveal).toEqual({ editor: "modified", lineNumber: 2 });
      },
    );
  });
});
