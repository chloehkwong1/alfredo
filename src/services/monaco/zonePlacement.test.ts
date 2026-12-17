import { describe, expect, it } from "vitest";
import type { DiffFile, DiffHunk, DiffLine } from "../../types";
import { buildHunkLineIndex } from "./hunkLines";
import { groupAtRow, placeLineItems, rowLineNumber, scrollTopToShow, zoneOrdinal } from "./zonePlacement";
import type { PlacedGroup } from "./zonePlacement";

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
const replacement = buildHunkLineIndex(
  fileWith([hunk(10, 10, [ctx(10, 10), del(11), del(12), add(11), ctx(13, 12)])]),
);
const LINE_COUNTS = { original: 20, modified: 19 };

/** Comments by the line they are on, one per key. */
function commentsOn(...keys: string[]): Map<string, string[]> {
  return new Map(keys.map((key) => [key, [`comment on ${key}`]]));
}

function placeInDiff(viewMode: "inline" | "side-by-side", ...keys: string[]): PlacedGroup<string>[] {
  return placeLineItems(commentsOn(...keys), replacement, "diff", viewMode, LINE_COUNTS);
}

describe("placeLineItems in a two-sided diff", () => {
  it("puts a new-side line's comments under that line of the new side", () => {
    const expected: PlacedGroup<string>[] = [{
      key: "new:11",
      editor: "modified",
      afterLineNumber: 11,
      oldLineLabel: null,
      beforeDeletedBlock: false,
      items: ["comment on new:11"],
    }];
    expect(placeInDiff("inline", "new:11")).toEqual(expected);
    expect(placeInDiff("side-by-side", "new:11")).toEqual(expected);
  });

  it("drops a new-side line the file no longer has", () => {
    expect(placeInDiff("inline", "new:9999")).toEqual([]);
    expect(placeInDiff("side-by-side", "new:20")).toEqual([]);
    expect(placeInDiff("side-by-side", "new:19")).toHaveLength(1);
  });

  it("puts an old-side line's comments under that line of the old side in split view", () => {
    expect(placeInDiff("side-by-side", "old:11")).toEqual([{
      key: "old:11",
      editor: "original",
      afterLineNumber: 11,
      oldLineLabel: null,
      beforeDeletedBlock: false,
      items: ["comment on old:11"],
    }]);
  });

  it("drops an old-side line the old file does not have in split view", () => {
    expect(placeInDiff("side-by-side", "old:21")).toEqual([]);
    expect(placeInDiff("side-by-side", "old:20")).toHaveLength(1);
  });

  it("puts a deleted line's comments above its block of deleted lines in inline view, named by old line", () => {
    expect(placeInDiff("inline", "old:11")).toEqual([{
      key: "old:11",
      editor: "modified",
      afterLineNumber: 10,
      oldLineLabel: 11,
      beforeDeletedBlock: true,
      items: ["comment on old:11"],
    }]);
  });

  it("puts an unchanged old line's comments under the same line of the new side in inline view", () => {
    expect(placeInDiff("inline", "old:13")).toEqual([{
      key: "old:13",
      editor: "modified",
      afterLineNumber: 12,
      oldLineLabel: null,
      beforeDeletedBlock: false,
      items: ["comment on old:13"],
    }]);
  });

  it("drops an old-side line that is in no hunk in inline view", () => {
    expect(placeInDiff("inline", "old:500")).toEqual([]);
  });

  it("orders two deleted lines of one block by old line", () => {
    const groups = placeInDiff("inline", "old:12", "old:11");
    expect(groups.map((group) => [group.key, group.afterLineNumber, group.oldLineLabel])).toEqual([
      ["old:11", 10, 11],
      ["old:12", 10, 12],
    ]);
  });

  it("puts a deleted block at the top of the file before the first line", () => {
    const index = buildHunkLineIndex(fileWith([hunk(1, 1, [del(1), ctx(2, 1)])]));
    const groups = placeLineItems(commentsOn("old:1"), index, "diff", "inline", LINE_COUNTS);
    expect(groups.map((group) => [group.afterLineNumber, group.beforeDeletedBlock])).toEqual([[0, true]]);
  });

  it("orders groups by side, then line, then old line", () => {
    const inline = placeInDiff("inline", "old:12", "new:12", "old:10", "new:10", "old:11");
    expect(inline.map((group) => `${group.key} after ${group.afterLineNumber}`)).toEqual([
      "new:10 after 10",
      "old:10 after 10",
      "old:11 after 10",
      "old:12 after 10",
      "new:12 after 12",
    ]);
    const split = placeInDiff("side-by-side", "new:10", "old:12", "new:2", "old:3");
    expect(split.map((group) => `${group.editor} ${group.afterLineNumber}`)).toEqual([
      "original 3",
      "original 12",
      "modified 2",
      "modified 10",
    ]);
  });

  it("keeps every comment of a line in the line's one group", () => {
    const byLine = new Map([["new:11", ["first", "second"]]]);
    const groups = placeLineItems(byLine, replacement, "diff", "inline", LINE_COUNTS);
    expect(groups).toHaveLength(1);
    expect(groups[0].items).toEqual(["first", "second"]);
  });

  it("makes no group for a line with nothing on it", () => {
    const byLine = new Map([["new:10", []], ["new:11", ["only"]], ["old:11", []]]);
    const groups = placeLineItems(byLine, replacement, "diff", "inline", LINE_COUNTS);
    expect(groups.map((group) => group.key)).toEqual(["new:11"]);
    expect(placeLineItems(byLine, replacement, "diff", "side-by-side", LINE_COUNTS).map((group) => group.key))
      .toEqual(["new:11"]);
  });

  it("places nothing when there is nothing to place", () => {
    expect(placeInDiff("inline")).toEqual([]);
    expect(placeInDiff("side-by-side")).toEqual([]);
  });
});

describe("placeLineItems in a deleted file", () => {
  // The one editor holds the old side, in either view.
  const deleted = buildHunkLineIndex(fileWith([hunk(1, 0, [del(1), del(2), del(3)])], "deleted"));
  const counts = { original: 3, modified: 0 };

  it.each(["inline", "side-by-side"] as const)(
    "puts an old-side line's comments under that line, with no label, in %s view",
    (viewMode) => {
      expect(placeLineItems(commentsOn("old:2"), deleted, "original-only", viewMode, counts)).toEqual([{
        key: "old:2",
        editor: "original",
        afterLineNumber: 2,
        oldLineLabel: null,
        beforeDeletedBlock: false,
        items: ["comment on old:2"],
      }]);
    },
  );

  it("drops an old-side line the file did not have", () => {
    expect(placeLineItems(commentsOn("old:4"), deleted, "original-only", "inline", counts)).toEqual([]);
  });

  it("drops new-side lines: the file has no new side", () => {
    expect(placeLineItems(commentsOn("new:1"), deleted, "original-only", "inline", counts)).toEqual([]);
    expect(placeLineItems(commentsOn("new:1"), deleted, "original-only", "side-by-side", counts)).toEqual([]);
  });
});

describe("placeLineItems in an added file", () => {
  const added = buildHunkLineIndex(fileWith([hunk(0, 1, [add(1), add(2), add(3)])], "added"));
  const counts = { original: 0, modified: 3 };

  it.each(["inline", "side-by-side"] as const)(
    "puts a new-side line's comments under that line in %s view",
    (viewMode) => {
      expect(placeLineItems(commentsOn("new:3"), added, "modified-only", viewMode, counts)).toEqual([{
        key: "new:3",
        editor: "modified",
        afterLineNumber: 3,
        oldLineLabel: null,
        beforeDeletedBlock: false,
        items: ["comment on new:3"],
      }]);
    },
  );

  it("drops a new-side line the file does not have", () => {
    expect(placeLineItems(commentsOn("new:4"), added, "modified-only", "inline", counts)).toEqual([]);
  });

  it("drops old-side lines: the file has no old side", () => {
    expect(placeLineItems(commentsOn("old:1"), added, "modified-only", "inline", counts)).toEqual([]);
    expect(placeLineItems(commentsOn("old:1"), added, "modified-only", "side-by-side", counts)).toEqual([]);
  });
});

describe("zoneOrdinal", () => {
  // Monaco's own zones after a line (the block of deleted lines among them)
  // set no ordinal and sort at the default, 10000; Monaco draws the zones
  // after one line lowest ordinal first.
  const MONACO_ZONE_ORDINAL = 10000;
  const ordinalsOf = (...keys: string[]) => placeInDiff("inline", ...keys).map(zoneOrdinal);

  it("puts a line's own comments above Monaco's zones after the line", () => {
    expect(ordinalsOf("new:10", "old:10")).toHaveLength(2);
    for (const ordinal of ordinalsOf("new:10", "old:10")) {
      expect(ordinal).toBeLessThan(MONACO_ZONE_ORDINAL);
    }
  });

  it("puts a deleted line's comments above the block Monaco draws after the same line", () => {
    expect(ordinalsOf("old:11", "old:12")).toHaveLength(2);
    for (const ordinal of ordinalsOf("old:11", "old:12")) {
      expect(ordinal).toBeLessThan(MONACO_ZONE_ORDINAL);
    }
  });

  it("stays above Monaco's block for a deleted line far down a long file", () => {
    const farDown = buildHunkLineIndex(
      fileWith([hunk(4_000_000, 4_000_000, [ctx(4_000_000, 4_000_000), del(4_000_001), del(4_000_002)])]),
    );
    const groups = placeLineItems(
      commentsOn("new:4000000", "old:4000001", "old:4000002"),
      farDown,
      "diff",
      "inline",
      { original: 5_000_000, modified: 5_000_000 },
    );
    const ordinals = groups.map(zoneOrdinal);
    expect(groups.map((group) => group.beforeDeletedBlock)).toEqual([false, true, true]);
    expect(ordinals).toEqual([...ordinals].sort((a, b) => a - b));
    expect(new Set(ordinals).size).toBe(3);
    expect(Math.max(...ordinals)).toBeLessThan(MONACO_ZONE_ORDINAL);
  });

  it("orders the groups after one line as placeLineItems does, each with an ordinal of its own", () => {
    const ordinals = ordinalsOf("new:10", "old:10", "old:11", "old:12");
    expect(ordinals).toEqual([...ordinals].sort((a, b) => a - b));
    expect(new Set(ordinals).size).toBe(4);
  });

  it("is a whole number Monaco keeps as it is, with the one below it free", () => {
    // Monaco does `ordinal | 0`: a fraction is dropped, and so is anything
    // past 32 bits.
    for (const ordinal of ordinalsOf("new:10", "old:10", "old:11")) {
      expect(ordinal | 0).toBe(ordinal);
      expect((ordinal - 1) | 0).toBe(ordinal - 1);
      expect(Math.abs(ordinal % 2)).toBe(0);
    }
  });
});

describe("rowLineNumber", () => {
  const rowOf = (viewMode: "inline" | "side-by-side", key: string) =>
    rowLineNumber(placeInDiff(viewMode, key)[0], replacement);

  it("is a new-side line's own number", () => {
    expect(rowOf("inline", "new:11")).toBe(11);
  });

  it("is an unchanged old line's new-side number, in both views", () => {
    expect(rowOf("inline", "old:13")).toBe(12);
    expect(rowOf("side-by-side", "old:13")).toBe(12);
  });

  it("is a deleted line's old number, in both views", () => {
    expect(rowOf("inline", "old:12")).toBe(12);
    expect(rowOf("side-by-side", "old:12")).toBe(12);
  });

  it("is the old number of a line in a deleted file", () => {
    const deletedFile = buildHunkLineIndex(fileWith([hunk(1, 0, [del(1), del(2), del(3)])], "deleted"));
    const [group] = placeLineItems(commentsOn("old:2"), deletedFile, "original-only", "inline", { original: 3, modified: 0 });
    expect(rowLineNumber(group, deletedFile)).toBe(2);
  });
});

describe("groupAtRow", () => {
  it("finds the group of the line with that row number", () => {
    const groups = placeInDiff("inline", "new:10", "new:11");
    expect(groupAtRow(groups, replacement, 11)?.key).toBe("new:11");
  });

  it("finds an unchanged old line by its new-side number", () => {
    const groups = placeInDiff("side-by-side", "old:13");
    expect(groupAtRow(groups, replacement, 12)?.key).toBe("old:13");
    expect(groupAtRow(groups, replacement, 13)).toBeNull();
  });

  it("takes the new side's where a deleted and an added line share the number", () => {
    expect(groupAtRow(placeInDiff("inline", "old:11", "new:11"), replacement, 11)?.key).toBe("new:11");
    expect(groupAtRow(placeInDiff("side-by-side", "old:11", "new:11"), replacement, 11)?.key).toBe("new:11");
  });

  it("takes the old side's when only it has that number", () => {
    expect(groupAtRow(placeInDiff("inline", "old:11", "new:10"), replacement, 11)?.key).toBe("old:11");
  });

  it("finds nothing for a row with no group", () => {
    expect(groupAtRow(placeInDiff("inline", "new:11"), replacement, 12)).toBeNull();
    expect(groupAtRow([], replacement, 11)).toBeNull();
  });
});

describe("scrollTopToShow", () => {
  it("puts a block that fits in the middle of the view", () => {
    // 200 tall in a view of 600: 200 to spare above and below.
    expect(scrollTopToShow(1000, 1200, 600)).toBe(800);
  });

  it("puts a block as tall as the view at its top", () => {
    expect(scrollTopToShow(1000, 1600, 600)).toBe(1000);
  });

  it("starts a block taller than the view from its top", () => {
    expect(scrollTopToShow(1000, 1900, 600)).toBe(1000);
  });

  it("does not scroll above the start of the text", () => {
    expect(scrollTopToShow(50, 150, 600)).toBe(0);
  });

  it("gives a whole number of pixels", () => {
    expect(scrollTopToShow(1000, 1205, 600)).toBe(803);
  });
});
