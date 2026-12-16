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
