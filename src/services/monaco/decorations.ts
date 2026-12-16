import type { DiffFile } from "../../types";

/**
 * Whether a file's text can be drawn. A side arrives as `null` when the
 * backend left it out (binary, or over the size limit), and for the side an
 * added or deleted file does not have. A changed file with one side missing is
 * not drawable: it would read as wholly added or wholly deleted.
 */
export function isRenderable(
  status: DiffFile["status"],
  original: string | null,
  modified: string | null,
): boolean {
  if (status === "added") return modified != null;
  if (status === "deleted") return original != null;
  return original != null && modified != null;
}

/**
 * What a file is drawn as: an added or deleted file has one side, so it gets
 * one editor holding that side; every other file gets the two-sided diff.
 */
export function surfaceKindFor(
  status: DiffFile["status"],
): "diff" | "modified-only" | "original-only" {
  if (status === "added") return "modified-only";
  if (status === "deleted") return "original-only";
  return "diff";
}

/** A file's text on both sides as the Monaco renderer gets it, or why it has none yet. */
export type DiffContent =
  | { status: "ready"; original: string | null; modified: string | null }
  | { status: "loading" }
  | { status: "unavailable" };

/**
 * Where one side of a file's text comes from: nowhere (the side does not
 * exist, or is binary or over 5 MB), the diff list, or a fetch of its own for
 * a side over 1 MB. A fetched side's `version` names the text it returns: its
 * blob, or for a working-tree file its hunks, which change whenever the file does.
 */
export type SideSource =
  | { kind: "none" }
  | { kind: "listed"; text: string }
  | { kind: "on-demand"; version: string; blobOid: string | null };

/** What a fetch of a side brought back, and for which version. `text` is null
 *  when there is nothing to draw: binary or over 5 MB by then, or the fetch failed. */
export interface FetchedSide {
  version: string;
  text: string | null;
}

export function sideSource(file: DiffFile, side: "original" | "modified"): SideSource {
  const text = side === "original" ? file.originalContent : file.modifiedContent;
  if (text != null) return { kind: "listed", text };
  const oversized = side === "original" ? file.originalOversized : file.modifiedOversized;
  if (!oversized) return { kind: "none" };
  if (oversized.blobOid != null) {
    return { kind: "on-demand", version: oversized.blobOid, blobOid: oversized.blobOid };
  }
  // The working-tree file has no blob. Every header and line of the hunks,
  // so any edit to the file gives a new version.
  const hunkText = file.hunks
    .map((hunk) => [hunk.header, ...hunk.lines.map((line) => line.content)].join("\n"))
    .join("\n");
  return { kind: "on-demand", version: `worktree\n${hunkText}`, blobOid: null };
}

type SideState = { status: "ready"; text: string | null } | { status: "loading" } | { status: "unavailable" };

function sideState(source: SideSource, fetched: FetchedSide | null): SideState {
  if (source.kind === "none") return { status: "ready", text: null };
  if (source.kind === "listed") return { status: "ready", text: source.text };
  if (fetched?.version === source.version) {
    return fetched.text == null ? { status: "unavailable" } : { status: "ready", text: fetched.text };
  }
  // Fetching this version: the text of the one before stands in until it lands.
  return fetched?.text != null ? { status: "ready", text: fetched.text } : { status: "loading" };
}

/**
 * The content to draw from where each side comes from and what has been
 * fetched so far. A side being fetched again keeps its previous text, so the
 * editor does not blank on a refresh. A side with nothing to draw makes the
 * whole file unavailable, even while the other side still loads.
 */
export function resolveDiffContent(
  sources: { original: SideSource; modified: SideSource },
  fetched: { original: FetchedSide | null; modified: FetchedSide | null },
): DiffContent {
  const original = sideState(sources.original, fetched.original);
  const modified = sideState(sources.modified, fetched.modified);
  if (original.status === "unavailable" || modified.status === "unavailable") return { status: "unavailable" };
  if (original.status === "loading" || modified.status === "loading") return { status: "loading" };
  return { status: "ready", original: original.text, modified: modified.text };
}

/** One replacement of text in an editor model. Lines and columns count from 1,
 *  as Monaco's do. */
export interface LineEdit {
  range: {
    startLineNumber: number;
    startColumn: number;
    endLineNumber: number;
    endColumn: number;
  };
  text: string;
}

/**
 * The one edit that makes a model showing `shownLines` show `text`, touching
 * only the lines that differ, or `null` when it already does.
 *
 * `text` is read the way a Monaco model reads it: a line ends at `\r\n`, `\r`
 * or `\n`, and a leading byte order mark is not part of the first line. The
 * edit's own line breaks are `\n`; a model turns them into its own kind.
 */
export function changedLinesEdit(shownLines: readonly string[], text: string): LineEdit | null {
  const lines = (text.charCodeAt(0) === 0xfeff ? text.slice(1) : text).split(/\r\n|\r|\n/);
  const shortest = Math.min(shownLines.length, lines.length);

  let sameAtStart = 0;
  while (sameAtStart < shortest && shownLines[sameAtStart] === lines[sameAtStart]) sameAtStart++;
  let sameAtEnd = 0;
  while (
    sameAtEnd < shortest - sameAtStart
    && shownLines[shownLines.length - 1 - sameAtEnd] === lines[lines.length - 1 - sameAtEnd]
  ) {
    sameAtEnd++;
  }

  // The shown lines `first`…`last` give way to `inserted`. With nothing to
  // remove, `last` is the line before `first`.
  const first = sameAtStart + 1;
  const last = shownLines.length - sameAtEnd;
  const inserted = lines.slice(sameAtStart, lines.length - sameAtEnd);
  const removesLines = last >= first;
  if (!removesLines && inserted.length === 0) return null;

  const endOf = (lineNumber: number) => shownLines[lineNumber - 1].length + 1;

  if (removesLines && inserted.length > 0) {
    return {
      range: { startLineNumber: first, startColumn: 1, endLineNumber: last, endColumn: endOf(last) },
      text: inserted.join("\n"),
    };
  }
  // Whole lines come or go, each with one line break: the one after it, or at
  // the end of the file the one before it.
  if (sameAtEnd > 0) {
    return {
      range: { startLineNumber: first, startColumn: 1, endLineNumber: last + 1, endColumn: 1 },
      text: inserted.map((line) => `${line}\n`).join(""),
    };
  }
  return {
    range: {
      startLineNumber: first - 1,
      startColumn: endOf(first - 1),
      endLineNumber: shownLines.length,
      endColumn: endOf(shownLines.length),
    },
    text: inserted.map((line) => `\n${line}`).join(""),
  };
}
