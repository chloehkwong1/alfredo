import type { editor } from "monaco-editor";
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
export type SurfaceKind = "diff" | "modified-only" | "original-only";

/** What a file with that status is drawn as. */
export function surfaceKindFor(status: DiffFile["status"]): SurfaceKind {
  if (status === "added") return "modified-only";
  if (status === "deleted") return "original-only";
  return "diff";
}

// A row is as tall as a line of the editors (`diffSurface.ts`, `lineHeight`).
const ROW_HEIGHT_PX = 20;
// Monaco draws a bar 24px tall where it folds unchanged lines away
// (`hideUnchangedRegionsFeature.js`): one above most hunks, and one under the
// last. Two rows a hunk leaves room for them.
const FOLD_ROWS_PER_HUNK = 2;
// A file with no hunks still draws something: one fold bar, or a notice.
const FEWEST_ROWS = 2;
const MOST_ROWS = 200;

/**
 * About how tall a file's diff is drawn, in pixels, worked out from its
 * hunks alone: what a card in a page of cards keeps free for editors that
 * have not been there yet, so that the cards under it start out about where
 * they will be. A row for each hunk line and room for the folds around each
 * hunk; no more than 4,000px, however long the diff.
 *
 * Split view puts a removed line beside the added line that replaced it, and
 * inline view wraps long lines, so the real height can be well off either way.
 */
export function estimatedDiffHeight(file: Pick<DiffFile, "hunks">): number {
  let rows = 0;
  for (const hunk of file.hunks) {
    rows += hunk.lines.length + FOLD_ROWS_PER_HUNK;
    if (rows >= MOST_ROWS) break;
  }
  return Math.min(MOST_ROWS, Math.max(FEWEST_ROWS, rows)) * ROW_HEIGHT_PX;
}

/** The most lines a card in a page of cards draws; a longer one shows a
 *  notice instead. A card is as tall as what it draws, and the time WebKit
 *  takes to remove a card grows faster than its height, with the page frozen
 *  meanwhile: measured on wrapped lines, 80 ms at 1,000 lines, 0.4 s at
 *  2,000, 2.5 s at 5,000, and over three minutes at 60,000. A file on its own
 *  scrolls inside its editor, so it has no such limit. */
export const MOST_LINES_IN_LIST = 1_000;

/**
 * How many rows a card in a page of cards draws: its hunks' lines (an added
 * or deleted file's one hunk is the whole file), or the longer side's when
 * the whole file is shown (`wholeFile`, else `null`). Side by side, a hunk's
 * removed and added lines sit beside each other, so it draws the more of
 * the two.
 */
export function linesDrawnInList(
  file: Pick<DiffFile, "hunks">,
  wholeFile: { original: number; modified: number } | null,
  viewMode: "inline" | "side-by-side",
): number {
  if (wholeFile) return Math.max(wholeFile.original, wholeFile.modified);
  let rows = 0;
  for (const hunk of file.hunks) {
    if (viewMode === "inline") {
      rows += hunk.lines.length;
      continue;
    }
    let added = 0;
    let removed = 0;
    for (const line of hunk.lines) {
      if (line.lineType === "addition") added++;
      else if (line.lineType === "deletion") removed++;
    }
    rows += hunk.lines.length - added - removed + Math.max(added, removed);
  }
  return rows;
}

/** Something under a line of a card's editors that a reader might type in. */
export interface ZoneField {
  /** `editable` is any element with `contenteditable` on. */
  kind: "textarea" | "input" | "editable";
  /** An `input`'s type as the browser reads it ("text" when it gives none);
   *  "" for the other kinds. */
  inputType: string;
  /** What it holds: its value, or the text of an editable element. */
  text: string;
}

/** What a reader has going in a card that its editors going away would end. */
export interface EditorUse {
  /** The focus is in the card: in its code, or in something under one of its
   *  lines. */
  focusInCard: boolean;
  /** The fields under the card's lines: a comment being edited, a reply
   *  being written, and also what only looks like one to the page (the tick
   *  boxes of a task list in a PR comment). */
  zoneFields: readonly ZoneField[];
  /** The box for a new comment on one of the file's lines is open. */
  writingComment: boolean;
}

// The kinds of `input` a reader types text into. The rest hold a value
// nobody typed: a tick box's is "on", ticked or not.
const TYPED_INPUT_TYPES: ReadonlySet<string> = new Set([
  "text", "search", "url", "tel", "email", "password", "number",
]);

function holdsTypedText(field: ZoneField): boolean {
  if (field.text === "") return false;
  return field.kind !== "input" || TYPED_INPUT_TYPES.has(field.inputType);
}

/**
 * Whether a card's editors can go while the card is far from what the page
 * shows. They take what is drawn under their lines with them, and the focus
 * if it is there, so they stay while the focus is in the card, while
 * something a reader typed under a line is still there, and while a new
 * comment is being written. The folds a reader opened and the selection are
 * lost with them, and that is accepted.
 */
export function canReleaseEditors(use: EditorUse): boolean {
  return !use.focusInCard
    && !use.writingComment
    && !use.zoneFields.some(holdsTypedText);
}

/**
 * A file's text on both sides as the Monaco renderer gets it, or why it has
 * none: not yet (`loading`), or not at all (`unavailable`). Unavailable is a
 * side that is binary or over 5 MB, unless `fetchFailed` says that a side
 * over 1 MB could not be fetched, after every try.
 */
export type DiffContent =
  | { status: "ready"; original: string | null; modified: string | null }
  | { status: "loading" }
  | { status: "unavailable"; fetchFailed?: true };

/**
 * Where one side of a file's text comes from: nowhere (the side does not
 * exist, or is binary or over 5 MB), the diff list, or a fetch of its own for
 * a side over 1 MB. A fetched side's `version` names the text it returns: its
 * blob, or for a working-tree file a hash of its hunks, which change whenever
 * the file does.
 */
export type SideSource =
  | { kind: "none" }
  | { kind: "listed"; text: string }
  | { kind: "on-demand"; version: string; blobOid: string | null };

/** What a fetch of a side brought back, and for which version. `text` is null
 *  when there is nothing to draw: binary or over 5 MB by then, or, with
 *  `failed`, every try at fetching it failed. */
export interface FetchedSide {
  version: string;
  text: string | null;
  failed?: true;
}

// A failed fetch of a side is tried again this long after, and given up on
// after this many tries in all.
export const FETCH_RETRY_MS = 10_000;
const FETCH_TRIES = 5;

/** What follows the `failures`th failed fetch in a row of one version of a side. */
export function afterFailedFetch(failures: number): "retry" | "give-up" {
  return failures < FETCH_TRIES ? "retry" : "give-up";
}

/**
 * Whether a file could be drawn once its on-demand sides are fetched: every
 * side that a file with its status is drawn from (`isRenderable`) has text on
 * the list or a marker to fetch it by. If not, no fetch can change that, and
 * none is made.
 */
export function canBecomeRenderable(
  status: DiffFile["status"],
  sources: { original: SideSource; modified: SideSource },
): boolean {
  const mayHaveText = (source: SideSource) => (source.kind === "none" ? null : "");
  return isRenderable(status, mayHaveText(sources.original), mayHaveText(sources.modified));
}

// What starts the version of a working-tree side, and of no blob.
const WORKING_TREE_VERSION = "worktree:";

export function sideSource(file: DiffFile, side: "original" | "modified"): SideSource {
  const text = side === "original" ? file.originalContent : file.modifiedContent;
  if (text != null) return { kind: "listed", text };
  const oversized = side === "original" ? file.originalOversized : file.modifiedOversized;
  if (!oversized) return { kind: "none" };
  if (oversized.blobOid != null) {
    return { kind: "on-demand", version: oversized.blobOid, blobOid: oversized.blobOid };
  }
  // The working-tree file has no blob, but its hunks change whenever it does.
  return { kind: "on-demand", version: `${WORKING_TREE_VERSION}${hunksHash(file.hunks)}`, blobOid: null };
}

/**
 * A 64-bit hash of every hunk header and line, as 16 hex characters: short
 * whatever the hunks hold (an untracked file's one hunk is the whole file),
 * and different when any of their text changes. Two 32-bit FNV-style lanes
 * with a final mix (the cyrb53 scheme). Each line ends with a code no UTF-16
 * unit has, so text moving across a line break changes the hash too.
 */
function hunksHash(hunks: DiffFile["hunks"]): string {
  const LINE_END = 0x10000;
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  const mix = (code: number) => {
    h1 = Math.imul(h1 ^ code, 2654435761);
    h2 = Math.imul(h2 ^ code, 1597334677);
  };
  const mixLine = (text: string) => {
    for (let i = 0; i < text.length; i++) mix(text.charCodeAt(i));
    mix(LINE_END);
  };
  for (const hunk of hunks) {
    mixLine(hunk.header);
    for (const line of hunk.lines) mixLine(line.content);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  const hex = (n: number) => (n >>> 0).toString(16).padStart(8, "0");
  return hex(h2) + hex(h1);
}

type SideState =
  | { status: "ready"; text: string | null }
  | { status: "loading" }
  | { status: "unavailable"; fetchFailed: boolean };

function sideState(source: SideSource, fetched: FetchedSide | null): SideState {
  if (source.kind === "none") return { status: "ready", text: null };
  if (source.kind === "listed") return { status: "ready", text: source.text };
  if (fetched?.version === source.version) {
    return fetched.text == null
      ? { status: "unavailable", fetchFailed: fetched.failed === true }
      : { status: "ready", text: fetched.text };
  }
  // Fetching this version. For the working-tree file the text of the version
  // before stands in until it lands: it is the same file, changing under the
  // reader. A blob's text never stands in for another's, nor for the
  // working-tree file: that is another commit, or another view of the file.
  const sameFileAsBefore = source.blobOid === null && fetched?.version.startsWith(WORKING_TREE_VERSION);
  return sameFileAsBefore && fetched?.text != null ? { status: "ready", text: fetched.text } : { status: "loading" };
}

/**
 * The content to draw from where each side comes from and what has been
 * fetched so far. A working-tree side being fetched again keeps its previous
 * text, so the editor does not blank each time the file is edited. A side
 * with nothing to draw makes the whole file unavailable, even while the
 * other side still loads.
 */
export function resolveDiffContent(
  sources: { original: SideSource; modified: SideSource },
  fetched: { original: FetchedSide | null; modified: FetchedSide | null },
): DiffContent {
  const original = sideState(sources.original, fetched.original);
  const modified = sideState(sources.modified, fetched.modified);
  if (original.status === "unavailable" || modified.status === "unavailable") {
    const fetchFailed = (original.status === "unavailable" && original.fetchFailed)
      || (modified.status === "unavailable" && modified.fetchFailed);
    return fetchFailed ? { status: "unavailable", fetchFailed: true } : { status: "unavailable" };
  }
  if (original.status === "loading" || modified.status === "loading") return { status: "loading" };
  return { status: "ready", original: original.text, modified: modified.text };
}

// U+240D, the picture of a carriage return.
const CARRIAGE_RETURN_SYMBOL = "\u240d";

/**
 * A file's text with a line break wherever git sees one and nowhere else:
 * what an editor model must be given. Git ends a line at `\n`. A Monaco model
 * ends one at a `\r` on its own as well, so every line under such a `\r`
 * would be numbered one higher than the hunks number it, and a comment made
 * there would be recorded against another line. Each `\r` that no `\n`
 * follows becomes the symbol for one, which stays in its line. `\r\n` is
 * left as it is: a model keeps that as one line break.
 */
export function withGitLineBreaks(text: string): string {
  return text.includes("\r") ? text.replace(/\r(?!\n)/g, CARRIAGE_RETURN_SYMBOL) : text;
}

/** How many lines a model given `text` has (`withGitLineBreaks`): one, and
 *  one more for each `\n`. */
export function gitLineCount(text: string): number {
  let count = 1;
  for (let at = text.indexOf("\n"); at !== -1; at = text.indexOf("\n", at + 1)) count++;
  return count;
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
 * (The diff view hands both a model and this function text that has been
 * through `withGitLineBreaks`, which has no `\r` on its own left in it.)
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

/**
 * The new-side number of an old-side line that Monaco's diff of the two
 * sides left unchanged, or `null` for a line inside one of its changes.
 *
 * `lineChanges` is what `getLineChanges()` gives, top of the file first. A
 * change with no lines on a side has 0 as that side's end, and as its start
 * the line above where the lines would be.
 */
export function modifiedLineForOriginal(
  lineChanges: readonly Pick<
    editor.ILineChange,
    "originalStartLineNumber" | "originalEndLineNumber" | "modifiedStartLineNumber" | "modifiedEndLineNumber"
  >[],
  originalLine: number,
): number | null {
  // How much further down the new side a line below the changes so far is.
  let shift = 0;
  for (const change of lineChanges) {
    const hasOriginalLines = change.originalEndLineNumber !== 0;
    // The last line of each side that is not below the change.
    const originalEnd = hasOriginalLines ? change.originalEndLineNumber : change.originalStartLineNumber;
    const modifiedEnd = change.modifiedEndLineNumber !== 0 ? change.modifiedEndLineNumber : change.modifiedStartLineNumber;
    if (originalLine > originalEnd) {
      shift = modifiedEnd - originalEnd;
    } else if (hasOriginalLines && originalLine >= change.originalStartLineNumber) {
      return null;
    } else {
      break;
    }
  }
  return originalLine + shift;
}
