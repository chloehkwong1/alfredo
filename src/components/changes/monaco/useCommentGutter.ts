import { useEffect, useRef } from "react";
import type { editor } from "monaco-editor";
import type { DiffSide } from "../../../types";
import type { DiffSurface, MonacoDiffMode } from "../../../services/monaco/diffSurface";
import type { HunkLineIndex } from "../../../services/monaco/hunkLines";

export interface CommentGutterOptions {
  filePath: string;
  /** The file's hunk lines: only these take a comment. */
  hunkLines: HunkLineIndex;
  viewMode: MonacoDiffMode;
  onAddAnnotation: (filePath: string, lineNumber: number, side: DiffSide) => void;
}

/** The classes of the "+" element and of the line number beside it; styled
 *  in `globals.css`. */
const COMMENT_PLUS_CLASS = "alfredo-monaco-comment-plus";
const COMMENT_LINE_NUMBER_CLASS = "alfredo-monaco-comment-line-number";

// The "+" sits in the line-decorations lane: the strip between the line
// numbers and the code. The lane is always there at a fixed width
// (`lineDecorationsWidth`), so the code does not move when the "+" appears,
// and nothing else is drawn in it here (no fold arrows, no diff indicators).
// On a wrapped line only the first row gets the "+". The line's number, which
// starts the comment too, is marked so that it shows it can be clicked.
const COMMENT_PLUS: editor.IModelDecorationOptions = {
  firstLineDecorationClassName: COMMENT_PLUS_CLASS,
  lineNumberClassName: COMMENT_LINE_NUMBER_CLASS,
};

// Monaco loads on demand, so its enums cannot be imported here as values.
// Typed as the enum's members, these numbers are still checked against
// `monaco.d.ts`.
const GUTTER_GLYPH_MARGIN: editor.MouseTargetType.GUTTER_GLYPH_MARGIN = 2;
const GUTTER_LINE_NUMBERS: editor.MouseTargetType.GUTTER_LINE_NUMBERS = 3;
const GUTTER_LINE_DECORATIONS: editor.MouseTargetType.GUTTER_LINE_DECORATIONS = 4;
const CONTENT_TEXT: editor.MouseTargetType.CONTENT_TEXT = 6;
const CONTENT_EMPTY: editor.MouseTargetType.CONTENT_EMPTY = 7;

/**
 * The line the mouse is on, in its gutter or its code, or `null` when it is
 * on no line. Monaco also names a nearby line for a view zone, a widget (the
 * "N hidden lines" bar is one) and the space under the last line: none of
 * those is a line.
 */
function lineUnderMouse(target: editor.IMouseTarget | null): number | null {
  switch (target?.type) {
    case GUTTER_GLYPH_MARGIN:
    case GUTTER_LINE_NUMBERS:
    case GUTTER_LINE_DECORATIONS:
    case CONTENT_EMPTY:
      return target.detail.isAfterLines ? null : target.position.lineNumber;
    case CONTENT_TEXT:
      return target.position.lineNumber;
    default:
      return null;
  }
}

/**
 * Shows the "+" on the line under the mouse when that line takes a comment,
 * and starts the comment on a click on the "+" or on the line's number.
 * Returns the way to undo it.
 */
function attachCommentGutter(
  side: editor.ICodeEditor,
  commentableLines: () => ReadonlySet<number>,
  onAddComment: (lineNumber: number) => void,
): () => void {
  const plus = side.createDecorationsCollection();
  let plusLine: number | null = null;
  const showPlusOn = (line: number | null) => {
    if (line === plusLine) return;
    plusLine = line;
    plus.set(line === null ? [] : [{
      range: { startLineNumber: line, startColumn: 1, endLineNumber: line, endColumn: 1 },
      options: COMMENT_PLUS,
    }]);
  };
  const hidePlus = () => showPlusOn(null);

  const commentableLineAt = (target: editor.IMouseTarget | null): number | null => {
    const line = lineUnderMouse(target);
    return line !== null && commentableLines().has(line) ? line : null;
  };

  const listeners = [
    side.onMouseMove((e) => showPlusOn(commentableLineAt(e.target))),
    side.onMouseLeave(hidePlus),
    // Scrolling moves another line under a mouse that stays where it is, and
    // an edit can turn the line under it into another one. No mouse event
    // says so, so the "+" goes until the mouse moves again.
    side.onDidScrollChange((e) => {
      if (e.scrollTopChanged) hidePlus();
    }),
    side.onDidChangeModelContent(hidePlus),
    side.onMouseDown((e) => {
      if (!e.event.leftButton) return;
      if (e.target.type !== GUTTER_LINE_DECORATIONS && e.target.type !== GUTTER_LINE_NUMBERS) return;
      // In the gutter Monaco gives the start of the row under the mouse:
      // column 1 on a line's first row, where the "+" and the number are, and
      // a later column on the rows the line wraps onto.
      if (e.target.position.column !== 1) return;
      const line = commentableLineAt(e.target);
      if (line !== null) onAddComment(line);
    }),
  ];
  // As above, for the page scrolling the editor along under the mouse (the
  // stacked layout). Anything else that scrolls leaves the "+" alone.
  const hidePlusWhenScrolledAlong = (e: Event) => {
    if (e.target instanceof Node && e.target.contains(side.getDomNode())) hidePlus();
  };
  window.addEventListener("scroll", hidePlusWhenScrolledAlong, { capture: true, passive: true });

  return () => {
    window.removeEventListener("scroll", hidePlusWhenScrolledAlong, { capture: true });
    for (const listener of listeners) listener.dispose();
    plus.clear();
  };
}

/**
 * The gutter "+" that starts a comment on a line of the diff. A click on the
 * code selects text, as in any editor, so the "+" and the line's number
 * beside it are the way in.
 *
 * It shows on the hunk line under the mouse: on the new side for a context or
 * added line, on the old side for a deleted line. Inline, a changed file
 * draws its deleted lines as red blocks inside the new side's editor; those
 * take no comment, only split view's left side does. A deleted file's one
 * editor is its old side in either view.
 */
export function useCommentGutter(surface: DiffSurface | null, options: CommentGutterOptions): void {
  // Read when the mouse acts, so a refresh of the diff re-attaches nothing.
  const latest = useRef(options);
  useEffect(() => {
    latest.current = options;
  });

  const newSide = surface?.modified ?? null;
  const oldSide = surface && (surface.diffEditor === null || options.viewMode === "side-by-side")
    ? surface.original
    : null;

  useEffect(() => {
    if (!newSide) return;
    return attachCommentGutter(
      newSide,
      () => latest.current.hunkLines.newLines,
      (line) => latest.current.onAddAnnotation(latest.current.filePath, line, "new"),
    );
  }, [newSide]);

  useEffect(() => {
    if (!oldSide) return;
    return attachCommentGutter(
      oldSide,
      () => latest.current.hunkLines.deletedOldLines,
      (line) => latest.current.onAddAnnotation(latest.current.filePath, line, "old"),
    );
  }, [oldSide]);
}
