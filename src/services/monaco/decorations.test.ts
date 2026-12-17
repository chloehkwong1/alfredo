import { describe, it, expect } from "vitest";
import {
  afterFailedFetch,
  canBecomeRenderable,
  canReleaseEditors,
  changedLinesEdit,
  estimatedDiffHeight,
  FETCH_RETRY_MS,
  gitLineCount,
  isRenderable,
  linesDrawnInList,
  modifiedLineForOriginal,
  resolveDiffContent,
  sideSource,
  surfaceKindFor,
  withGitLineBreaks,
} from "./decorations";
import type { LineEdit, SideSource } from "./decorations";
import type { DiffFile } from "../../types";
import { pathToLanguageId } from "./languages";

describe("isRenderable", () => {
  it("refuses a modified file with one side missing", () => {
    expect(isRenderable("modified", "a\n", null)).toBe(false);
    expect(isRenderable("modified", null, "a\n")).toBe(false);
  });

  it("refuses a renamed file with one side missing", () => {
    expect(isRenderable("renamed", "a\n", null)).toBe(false);
  });

  it("refuses a file with no text on either side (binary or oversized)", () => {
    expect(isRenderable("modified", null, null)).toBe(false);
    expect(isRenderable("added", null, null)).toBe(false);
    expect(isRenderable("deleted", null, null)).toBe(false);
  });

  it("accepts a modified file with both sides", () => {
    expect(isRenderable("modified", "a\n", "b\n")).toBe(true);
  });

  it("accepts a renamed file with both sides", () => {
    expect(isRenderable("renamed", "a\n", "a\n")).toBe(true);
  });

  it("accepts an added file with only its new text", () => {
    expect(isRenderable("added", null, "hello\n")).toBe(true);
  });

  it("accepts a deleted file with only its old text", () => {
    expect(isRenderable("deleted", "bye\n", null)).toBe(true);
  });

  it("accepts an added file that is empty", () => {
    expect(isRenderable("added", null, "")).toBe(true);
  });

  it("accepts a modified file emptied on one side", () => {
    expect(isRenderable("modified", "a\n", "")).toBe(true);
  });
});

describe("surfaceKindFor", () => {
  it.each([
    ["added", "modified-only"],
    ["deleted", "original-only"],
    ["modified", "diff"],
    ["renamed", "diff"],
  ] as const)("draws a %s file as %s", (status, kind) => {
    expect(surfaceKindFor(status)).toBe(kind);
  });
});

/** A modified file with one hunk; `lines` are hunk line contents, origin char first. */
function modifiedFile(overrides: Partial<DiffFile> = {}, lines = [" a", "-b", "+c"]): DiffFile {
  return {
    path: "config/locales/en.json",
    status: "modified",
    additions: 1,
    deletions: 1,
    hunks: [{
      header: "@@ -1,2 +1,2 @@",
      oldStart: 1,
      newStart: 1,
      lines: lines.map((content) => ({ lineType: "context", content, oldLineNumber: 1, newLineNumber: 1 })),
    }],
    ...overrides,
  };
}

describe("sideSource", () => {
  it("takes the text the diff list carries", () => {
    const file = modifiedFile({ originalContent: "a\nb\n", modifiedContent: "a\nc\n" });
    expect(sideSource(file, "original")).toEqual({ kind: "listed", text: "a\nb\n" });
    expect(sideSource(file, "modified")).toEqual({ kind: "listed", text: "a\nc\n" });
  });

  it("has nothing for a side with neither text nor marker (missing, binary, over 5 MB)", () => {
    const file = modifiedFile({ originalContent: null, modifiedContent: null });
    expect(sideSource(file, "original")).toEqual({ kind: "none" });
    expect(sideSource(file, "modified")).toEqual({ kind: "none" });
  });

  it("fetches a side over 1 MB by its blob, once per blob", () => {
    const file = modifiedFile({ originalOversized: { blobOid: "a1b2" } });
    expect(sideSource(file, "original")).toEqual({ kind: "on-demand", blobOid: "a1b2", version: "a1b2" });
  });

  describe("a working-tree side's version", () => {
    const onDisk = { modifiedOversized: { blobOid: null } };
    const version = (file: DiffFile) => {
      const source = sideSource(file, "modified");
      if (source.kind !== "on-demand") throw new Error(`expected on-demand, got ${source.kind}`);
      expect(source.blobOid).toBeNull();
      return source.version;
    };
    const polled = version(modifiedFile(onDisk));

    it("stays the same for the same hunks arriving as new objects", () => {
      expect(version(modifiedFile(onDisk))).toBe(polled);
    });

    it("changes when any hunk line changes", () => {
      expect(version(modifiedFile(onDisk, [" a", "-b", "+c2"]))).not.toBe(polled);
      expect(version(modifiedFile(onDisk, [" a", "+b", "-c"]))).not.toBe(polled);
      expect(version(modifiedFile(onDisk, [" a", "-b", "+c", "+d"]))).not.toBe(polled);
      expect(version(modifiedFile(onDisk, [" a", "-b"]))).not.toBe(polled);
    });

    it("changes when text moves across a line break", () => {
      expect(version(modifiedFile(onDisk, ["+ab", "+c"])))
        .not.toBe(version(modifiedFile(onDisk, ["+ab+", "c"])));
    });

    it("changes when a hunk header changes", () => {
      const moved = modifiedFile(onDisk);
      moved.hunks[0].header = "@@ -4,2 +4,2 @@";
      expect(version(moved)).not.toBe(polled);
    });

    it("stays short however big the hunks are", () => {
      // An untracked 1.5 MB file: every line is in its one hunk.
      const lines = Array.from({ length: 30_000 }, (_, n) => `+"screens.step_${n}.helper": "Helper copy for step ${n}",`);
      const big = version(modifiedFile(onDisk, lines));
      expect(big.length).toBeLessThan(64);
      lines[29_999] = lines[29_999].replace("Helper", "Halper");
      expect(version(modifiedFile(onDisk, lines))).not.toBe(big);
    });
  });
});

describe("resolveDiffContent", () => {
  const listed = (text: string): SideSource => ({ kind: "listed", text });
  const onDemand = (version: string): SideSource => ({ kind: "on-demand", version, blobOid: version });
  const onDisk = (version: string): SideSource => ({ kind: "on-demand", version, blobOid: null });
  const none: SideSource = { kind: "none" };
  const notFetched = { original: null, modified: null };

  it("is ready with the listed text of both sides", () => {
    expect(resolveDiffContent({ original: listed("a\n"), modified: listed("b\n") }, notFetched))
      .toEqual({ status: "ready", original: "a\n", modified: "b\n" });
  });

  it("is ready with null for a side that has nothing, so the renderer decides", () => {
    expect(resolveDiffContent({ original: listed("a\n"), modified: none }, notFetched))
      .toEqual({ status: "ready", original: "a\n", modified: null });
  });

  it("is loading until a side over 1 MB is fetched", () => {
    expect(resolveDiffContent({ original: onDemand("v1"), modified: listed("b\n") }, notFetched))
      .toEqual({ status: "loading" });
  });

  it("is ready once each fetched side came back for its current version", () => {
    const content = resolveDiffContent(
      { original: onDemand("v1"), modified: onDemand("w1") },
      { original: { version: "v1", text: "big a\n" }, modified: { version: "w1", text: "big b\n" } },
    );
    expect(content).toEqual({ status: "ready", original: "big a\n", modified: "big b\n" });
  });

  it("keeps a working-tree side's previous text while it is fetched again", () => {
    // The same file, changing under the reader.
    const content = resolveDiffContent(
      { original: onDemand("v1"), modified: onDisk("worktree:2") },
      { original: { version: "v1", text: "big a\n" }, modified: { version: "worktree:1", text: "big b\n" } },
    );
    expect(content).toEqual({ status: "ready", original: "big a\n", modified: "big b\n" });
  });

  it("is loading while another blob is fetched, not showing the blob before", () => {
    // Another commit: the text of the one before is another file's.
    const content = resolveDiffContent(
      { original: onDemand("v2"), modified: onDemand("w1") },
      { original: { version: "v1", text: "big a\n" }, modified: { version: "w1", text: "big b\n" } },
    );
    expect(content).toEqual({ status: "loading" });
  });

  it("is loading when a working-tree side follows a blob, or a blob a working-tree side", () => {
    const fromBlobToDisk = resolveDiffContent(
      { original: listed("a\n"), modified: onDisk("worktree:1") },
      { original: null, modified: { version: "w1", text: "big b\n" } },
    );
    expect(fromBlobToDisk).toEqual({ status: "loading" });
    const fromDiskToBlob = resolveDiffContent(
      { original: listed("a\n"), modified: onDemand("w1") },
      { original: null, modified: { version: "worktree:1", text: "big b\n" } },
    );
    expect(fromDiskToBlob).toEqual({ status: "loading" });
  });

  it("is unavailable, and says the fetch failed, once a fetch has been given up on", () => {
    const content = resolveDiffContent(
      { original: onDemand("v1"), modified: listed("b\n") },
      { original: { version: "v1", text: null, failed: true }, modified: null },
    );
    expect(content).toEqual({ status: "unavailable", fetchFailed: true });
  });

  it("does not say a fetch failed when it came back with nothing", () => {
    const content = resolveDiffContent(
      { original: onDemand("v1"), modified: listed("b\n") },
      { original: { version: "v1", text: null }, modified: null },
    );
    expect(content).not.toHaveProperty("fetchFailed");
  });

  it("is unavailable when a fetch came back with nothing (binary or over 5 MB by then)", () => {
    const content = resolveDiffContent(
      { original: onDemand("v1"), modified: listed("b\n") },
      { original: { version: "v1", text: null }, modified: null },
    );
    expect(content).toEqual({ status: "unavailable" });
  });

  it("is unavailable when one side has nothing even while the other still loads", () => {
    const content = resolveDiffContent(
      { original: onDemand("v1"), modified: onDemand("w1") },
      { original: { version: "v1", text: null }, modified: null },
    );
    expect(content).toEqual({ status: "unavailable" });
  });

  it("is loading again when the earlier fetch had nothing and the side changed since", () => {
    const content = resolveDiffContent(
      { original: onDemand("v2"), modified: listed("b\n") },
      { original: { version: "v1", text: null }, modified: null },
    );
    expect(content).toEqual({ status: "loading" });
  });

  it("is ready for an added file once its one side is fetched", () => {
    const content = resolveDiffContent(
      { original: none, modified: onDemand("w1") },
      { original: null, modified: { version: "w1", text: "big\n" } },
    );
    expect(content).toEqual({ status: "ready", original: null, modified: "big\n" });
  });
});

describe("canBecomeRenderable", () => {
  const listed: SideSource = { kind: "listed", text: "a\n" };
  const onDemand: SideSource = { kind: "on-demand", version: "v1", blobOid: "v1" };
  const none: SideSource = { kind: "none" };

  it("is true for a changed file whose sides are each listed or fetchable", () => {
    expect(canBecomeRenderable("modified", { original: listed, modified: onDemand })).toBe(true);
    expect(canBecomeRenderable("renamed", { original: onDemand, modified: onDemand })).toBe(true);
  });

  it("is false for a changed file with a side that has neither text nor marker", () => {
    // Whatever the fetch of the other side brings back, the file is not drawn.
    expect(canBecomeRenderable("modified", { original: none, modified: onDemand })).toBe(false);
    expect(canBecomeRenderable("modified", { original: onDemand, modified: none })).toBe(false);
    expect(canBecomeRenderable("renamed", { original: none, modified: none })).toBe(false);
  });

  it("asks only for the one side an added or deleted file has", () => {
    expect(canBecomeRenderable("added", { original: none, modified: onDemand })).toBe(true);
    expect(canBecomeRenderable("added", { original: none, modified: none })).toBe(false);
    expect(canBecomeRenderable("deleted", { original: onDemand, modified: none })).toBe(true);
    expect(canBecomeRenderable("deleted", { original: none, modified: none })).toBe(false);
  });
});

describe("afterFailedFetch", () => {
  it("tries a failed fetch again, ten seconds later, up to five tries in all", () => {
    expect(FETCH_RETRY_MS).toBe(10_000);
    expect([1, 2, 3, 4].map(afterFailedFetch)).toEqual(["retry", "retry", "retry", "retry"]);
    expect(afterFailedFetch(5)).toBe("give-up");
    expect(afterFailedFetch(6)).toBe("give-up");
  });
});

describe("changedLinesEdit", () => {
  // What a Monaco model does with the edit: the range's text is replaced, and
  // the lines are whatever the result splits into.
  const applied = (shownLines: string[], edit: LineEdit): string[] => {
    const { startLineNumber, startColumn, endLineNumber, endColumn } = edit.range;
    const before = [
      ...shownLines.slice(0, startLineNumber - 1),
      shownLines[startLineNumber - 1].slice(0, startColumn - 1),
    ].join("\n");
    const after = [
      shownLines[endLineNumber - 1].slice(endColumn - 1),
      ...shownLines.slice(endLineNumber),
    ].join("\n");
    return (before + edit.text + after).split("\n");
  };

  const shown = ["one", "two", "three", "four", "five"];

  it("is nothing when the text is the same", () => {
    expect(changedLinesEdit(shown, "one\ntwo\nthree\nfour\nfive")).toBeNull();
    expect(changedLinesEdit([""], "")).toBeNull();
  });

  it("replaces only the line that changed", () => {
    expect(changedLinesEdit(shown, "one\ntwo\nTHREE\nfour\nfive")).toEqual({
      range: { startLineNumber: 3, startColumn: 1, endLineNumber: 3, endColumn: 6 },
      text: "THREE",
    });
  });

  it.each([
    ["a changed run of lines", "one\n2\n3\n3b\nfour\nfive"],
    ["lines added at the top", "zero\none\ntwo\nthree\nfour\nfive"],
    ["lines added in the middle", "one\ntwo\nnew\nnewer\nthree\nfour\nfive"],
    ["lines added at the end", "one\ntwo\nthree\nfour\nfive\nsix\nseven"],
    ["a trailing newline added", "one\ntwo\nthree\nfour\nfive\n"],
    ["lines removed at the top", "three\nfour\nfive"],
    ["lines removed in the middle", "one\nfive"],
    ["lines removed at the end", "one\ntwo"],
    ["a repeated line removed", "one\ntwo\nthree\nfive"],
    ["every line changed", "a\nb"],
    ["all text removed", ""],
  ])("reaches the new text for %s", (_case, text) => {
    const edit = changedLinesEdit(shown, text);
    expect(applied(shown, edit!)).toEqual(text.split("\n"));
  });

  it("reaches the new text from an empty file", () => {
    const edit = changedLinesEdit([""], "one\ntwo\n");
    expect(applied([""], edit!)).toEqual(["one", "two", ""]);
  });

  it("leaves the lines around a change alone", () => {
    const edit = changedLinesEdit(shown, "one\ntwo\nnew\nthree\nfour\nfive");
    expect(edit).toEqual({
      range: { startLineNumber: 3, startColumn: 1, endLineNumber: 3, endColumn: 1 },
      text: "new\n",
    });
  });

  it("reads line ends the way a Monaco model does", () => {
    // A model's lines carry no line ends, whichever kind the file uses.
    expect(changedLinesEdit(shown, "one\r\ntwo\r\nthree\r\nfour\r\nfive")).toBeNull();
    expect(changedLinesEdit(shown, "one\rtwo\nthree\r\nfour\nfive")).toBeNull();
  });

  it("ignores a byte order mark, which a Monaco model never holds", () => {
    expect(changedLinesEdit(shown, "\uFEFFone\ntwo\nthree\nfour\nfive")).toBeNull();
  });
});

describe("withGitLineBreaks", () => {
  // What a Monaco model would number the lines of: it ends one at "\r\n",
  // "\r" or "\n".
  const modelLines = (text: string) => text.split(/\r\n|\r|\n/);
  // What git and the backend's hunks number: a line ends at "\n".
  const gitLines = (text: string) => text.split("\n");

  it("keeps a lone carriage return in the middle of a line inside that line", () => {
    const text = "one\ntwo\nprogress 40%\rprogress 100%\nfour\n";
    const shown = withGitLineBreaks(text);
    expect(shown).toBe("one\ntwo\nprogress 40%\u240dprogress 100%\nfour\n");
    expect(modelLines(shown)).toHaveLength(gitLines(text).length);
    expect(modelLines(shown)[3]).toBe("four");
  });

  it("makes one line of a file whose only line endings are carriage returns", () => {
    const shown = withGitLineBreaks("one\rtwo\rthree\r");
    expect(shown).toBe("one\u240dtwo\u240dthree\u240d");
    expect(modelLines(shown)).toHaveLength(1);
  });

  it("leaves CRLF line endings as they are", () => {
    const text = "one\r\ntwo\r\nthree\r\n";
    expect(withGitLineBreaks(text)).toBe(text);
  });

  it("takes only the first of two carriage returns before a line feed", () => {
    expect(withGitLineBreaks("one\r\r\ntwo")).toBe("one\u240d\r\ntwo");
  });

  it("replaces a lone carriage return at the very end", () => {
    const shown = withGitLineBreaks("one\ntwo\r");
    expect(shown).toBe("one\ntwo\u240d");
    expect(modelLines(shown)).toHaveLength(2);
  });

  it("returns the same string when there is no carriage return", () => {
    const text = "one\ntwo\n";
    expect(withGitLineBreaks(text)).toBe(text);
    expect(withGitLineBreaks("")).toBe("");
  });
});

describe("gitLineCount", () => {
  it("counts the lines a model has once its text has git's line breaks", () => {
    const modelLineCount = (text: string) => withGitLineBreaks(text).split(/\r\n|\r|\n/).length;
    for (const text of [
      "",
      "one",
      "one\n",
      "one\ntwo\nthree",
      "one\r\ntwo\r\n",
      "one\ntwo\nprogress 40%\rprogress 100%\nfour\n",
      "one\rtwo\rthree\r",
      "one\r\r\ntwo",
    ]) {
      expect(gitLineCount(text)).toBe(modelLineCount(text));
    }
  });

  it("does not count a lone carriage return as a line break", () => {
    expect(gitLineCount("one\rtwo\nthree")).toBe(2);
  });
});

describe("modifiedLineForOriginal", () => {
  // Monaco's line changes: [original start, original end, modified start, modified end].
  const changes = (...ranges: [number, number, number, number][]) =>
    ranges.map(([originalStartLineNumber, originalEndLineNumber, modifiedStartLineNumber, modifiedEndLineNumber]) => ({
      originalStartLineNumber,
      originalEndLineNumber,
      modifiedStartLineNumber,
      modifiedEndLineNumber,
    }));

  it("keeps a line's number when nothing changed above it", () => {
    expect(modifiedLineForOriginal([], 7)).toBe(7);
    expect(modifiedLineForOriginal(changes([10, 11, 10, 10]), 9)).toBe(9);
  });

  it("moves a line below a change by the lines the change added or removed", () => {
    // Old lines 10-11 became new line 10.
    expect(modifiedLineForOriginal(changes([10, 11, 10, 10]), 12)).toBe(11);
    // Old line 10 became new lines 10-12.
    expect(modifiedLineForOriginal(changes([10, 10, 10, 12]), 11)).toBe(13);
  });

  it("has no new-side line for a line inside a change", () => {
    expect(modifiedLineForOriginal(changes([10, 11, 10, 10]), 10)).toBeNull();
    expect(modifiedLineForOriginal(changes([10, 11, 10, 10]), 11)).toBeNull();
  });

  it("reads an insertion, which names the old line above it and has no old end", () => {
    // Two lines added after old line 5, as new lines 6-7.
    const insertion = changes([5, 0, 6, 7]);
    expect(modifiedLineForOriginal(insertion, 5)).toBe(5);
    expect(modifiedLineForOriginal(insertion, 6)).toBe(8);
  });

  it("reads a deletion, which names the new line above it and has no new end", () => {
    // Old lines 5-6 removed; new line 4 is above where they were.
    const deletion = changes([5, 6, 4, 0]);
    expect(modifiedLineForOriginal(deletion, 4)).toBe(4);
    expect(modifiedLineForOriginal(deletion, 5)).toBeNull();
    expect(modifiedLineForOriginal(deletion, 7)).toBe(5);
  });

  it("adds up the changes above a line", () => {
    const both = changes([5, 0, 6, 7], [20, 22, 22, 22]);
    expect(modifiedLineForOriginal(both, 10)).toBe(12);
    expect(modifiedLineForOriginal(both, 23)).toBe(23);
  });
});

describe("estimatedDiffHeight", () => {
  const hunk = (lineCount: number): DiffFile["hunks"][number] => ({
    header: "@@",
    oldStart: 1,
    newStart: 1,
    lines: Array.from({ length: lineCount }, () => ({
      lineType: "context" as const,
      content: " a",
      oldLineNumber: 1,
      newLineNumber: 1,
    })),
  });

  it("gives each hunk line a row of 20px, and each hunk two more for the folds around it", () => {
    expect(estimatedDiffHeight({ hunks: [hunk(10)] })).toBe((10 + 2) * 20);
    expect(estimatedDiffHeight({ hunks: [hunk(5), hunk(7)] })).toBe((5 + 7 + 2 * 2) * 20);
  });

  it("keeps two rows for a file with no hunks (binary, or only renamed)", () => {
    expect(estimatedDiffHeight({ hunks: [] })).toBe(40);
  });

  it("stops at 200 rows however long the diff is", () => {
    expect(estimatedDiffHeight({ hunks: [hunk(197)] })).toBe(199 * 20);
    expect(estimatedDiffHeight({ hunks: [hunk(198)] })).toBe(4000);
    expect(estimatedDiffHeight({ hunks: [hunk(16000)] })).toBe(4000);
    expect(estimatedDiffHeight({ hunks: Array.from({ length: 500 }, () => hunk(3)) })).toBe(4000);
  });
});

describe("linesDrawnInList", () => {
  const hunk = (lineCount: number): DiffFile["hunks"][number] => ({
    header: "@@",
    oldStart: 1,
    newStart: 1,
    lines: Array.from({ length: lineCount }, () => ({
      lineType: "addition" as const,
      content: "+a",
      oldLineNumber: null,
      newLineNumber: 1,
    })),
  });

  it("counts the lines of every hunk", () => {
    expect(linesDrawnInList({ hunks: [hunk(10), hunk(7)] }, null, "inline")).toBe(17);
    expect(linesDrawnInList({ hunks: [] }, null, "inline")).toBe(0);
  });

  it("counts an added file's 60,000 lines (its one hunk is the whole file)", () => {
    expect(linesDrawnInList({ hunks: [hunk(60_000)] }, null, "inline")).toBe(60_000);
    expect(linesDrawnInList({ hunks: [hunk(60_000)] }, null, "side-by-side")).toBe(60_000);
  });

  it("side by side, counts a rewrite's removed and added lines once, as they sit beside each other", () => {
    const rewrite: DiffFile["hunks"][number] = {
      ...hunk(0),
      lines: [
        { lineType: "context", content: " a", oldLineNumber: 1, newLineNumber: 1 },
        ...Array.from({ length: 700 }, () => ({ lineType: "deletion" as const, content: "-b", oldLineNumber: 2, newLineNumber: null })),
        ...Array.from({ length: 690 }, () => ({ lineType: "addition" as const, content: "+c", oldLineNumber: null, newLineNumber: 2 })),
      ],
    };
    expect(linesDrawnInList({ hunks: [rewrite] }, null, "side-by-side")).toBe(701);
    expect(linesDrawnInList({ hunks: [rewrite] }, null, "inline")).toBe(1391);
  });

  it("counts the longer side when the whole file is shown", () => {
    expect(linesDrawnInList({ hunks: [hunk(4)] }, { original: 12_000, modified: 12_003 }, "inline")).toBe(12_003);
  });
});

describe("canReleaseEditors", () => {
  const idle = { focusInCard: false, zoneFields: [], writingComment: false };
  const textarea = (text: string) => ({ kind: "textarea" as const, inputType: "", text });
  const input = (inputType: string, text: string) => ({ kind: "input" as const, inputType, text });
  const editable = (text: string) => ({ kind: "editable" as const, inputType: "", text });

  it("lets go of editors nothing is being done in", () => {
    expect(canReleaseEditors(idle)).toBe(true);
  });

  it("keeps the editors of the card the focus is in", () => {
    expect(canReleaseEditors({ ...idle, focusInCard: true })).toBe(false);
  });

  it("keeps editors with text typed under one of their lines", () => {
    expect(canReleaseEditors({ ...idle, zoneFields: [textarea(""), textarea("a reply half written")] })).toBe(false);
    expect(canReleaseEditors({ ...idle, zoneFields: [input("text", "a gif to find")] })).toBe(false);
    expect(canReleaseEditors({ ...idle, zoneFields: [input("search", "cat")] })).toBe(false);
    expect(canReleaseEditors({ ...idle, zoneFields: [editable("typed into an editable element")] })).toBe(false);
  });

  it("lets go of editors whose fields are all empty", () => {
    expect(canReleaseEditors({ ...idle, zoneFields: [textarea(""), input("text", ""), editable("")] })).toBe(true);
  });

  // A PR comment draws "- [ ]" and "- [x]" as checkboxes, and a checkbox's
  // value is "on" whether or not it is ticked.
  it("lets go of editors over a comment with a task list in it", () => {
    expect(canReleaseEditors({ ...idle, zoneFields: [input("checkbox", "on"), input("checkbox", "on")] })).toBe(true);
  });

  it.each(["checkbox", "radio", "button", "submit", "hidden", "range", "color", "file"])(
    "does not take a %s input for something typed",
    (inputType) => {
      expect(canReleaseEditors({ ...idle, zoneFields: [input(inputType, "on")] })).toBe(true);
    },
  );

  it("keeps the editors of the file a new comment is being written on", () => {
    expect(canReleaseEditors({ ...idle, writingComment: true })).toBe(false);
  });
});

describe("pathToLanguageId", () => {
  // One path per extension the legacy renderer highlights
  // (`getLangFromPath` in services/syntaxHighlighter.ts), with the Monaco
  // language that must colour it.
  it.each([
    ["src/app.ts", "typescript"],
    ["src/App.tsx", "typescript"],
    ["src/app.js", "javascript"],
    ["src/App.jsx", "javascript"],
    ["src-tauri/src/lib.rs", "rust"],
    ["package.json", "json"],
    ["src/styles/theme.css", "css"],
    ["index.html", "html"],
    ["README.md", "markdown"],
    ["config/locales/en.yaml", "yaml"],
    ["config/locales/en.yml", "yaml"],
    ["scripts/setup.sh", "shell"],
    ["scripts/setup.bash", "shell"],
    ["scripts/setup.zsh", "shell"],
    ["tools/report.py", "python"],
    ["cmd/main.go", "go"],
    ["db/structure.sql", "sql"],
    ["app/models/shift.rb", "ruby"],
    ["lib/tasks/import.rake", "ruby"],
    ["florence.gemspec", "ruby"],
  ])("highlights %s as %s", (path, languageId) => {
    expect(pathToLanguageId(path)).toBe(languageId);
  });

  it("highlights TOML with the TOML grammar", () => {
    expect(pathToLanguageId("foo.toml")).toBe("toml");
  });

  it("highlights ERB templates with the ERB grammar, whatever they render", () => {
    expect(pathToLanguageId("x.html.erb")).toBe("erb");
  });

  it("ignores the case of the extension", () => {
    expect(pathToLanguageId("Cargo.TOML")).toBe("toml");
  });

  it("renders unknown extensions as plain text", () => {
    expect(pathToLanguageId("notes.xyz")).toBe("plaintext");
    expect(pathToLanguageId("Makefile")).toBe("plaintext");
  });
});
