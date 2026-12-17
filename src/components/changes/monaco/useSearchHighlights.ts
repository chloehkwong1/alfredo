import { useEffect, useMemo, useRef } from "react";
import type { editor } from "monaco-editor";
import type { DiffFile } from "../../../types";
import { afterFirstDiff } from "../../../services/monaco/diffSurface";
import type { DiffSurface, MonacoDiffMode } from "../../../services/monaco/diffSurface";
import type { HunkLineIndex } from "../../../services/monaco/hunkLines";
import type { DiffLayout } from "../../../services/monaco/renderer";
import { planSearch } from "../../../services/monaco/searchDecorations";
import type { SearchPlan } from "../../../services/monaco/searchDecorations";
import { scrollTopToShow } from "../../../services/monaco/zonePlacement";
import type { ZoneEditor } from "../../../services/monaco/zonePlacement";

export interface SearchHighlightOptions {
  file: DiffFile;
  hunkLines: HunkLineIndex;
  surfaceKind: "diff" | "modified-only" | "original-only";
  viewMode: MonacoDiffMode;
  layout: DiffLayout;
  /** What is in the search bar, as it is typed. */
  searchQuery: string;
  /** The match the reader is on, by hunk and line as the search bar numbers
   *  them; `null` when it is in another file. */
  activeSearchMatch: { hunkIndex: number; lineIndex: number } | null;
}

// A match and the match the reader is on; styled in `globals.css` with the
// legacy renderer's `--search-match` / `--search-match-active`. Monaco draws
// them behind the text and, with a `zIndex` above the 0 of its own
// decorations, over the tint of a changed line and of the changed characters
// in it (`viewParts/decorations/decorations.js` draws lowest `zIndex` first).
const MATCH: editor.IModelDecorationOptions = {
  className: "alfredo-monaco-search-match",
  zIndex: 1,
};
const ACTIVE_MATCH: editor.IModelDecorationOptions = {
  className: "alfredo-monaco-search-match-active",
  zIndex: 1,
};

// Inline view draws a changed file's deleted lines as a block inside the new
// side's editor: a view zone of Monaco's own, built from the old side's text,
// that no decoration reaches and that Monaco builds again on every diff. The
// old side's editor is still there beside it, as narrow as its line numbers
// (`diffEditorWidget.js`, the inline branch of the layout), and each deleted
// line's number in it is level with that line in the block
// (`diffEditorViewZones.js` pads the old side where a deleted line wraps). So
// a block that holds a match is marked on its old line numbers: decorations
// on the old side's model, which a new diff and a change of view leave alone.
const BLOCK_WITH_MATCH: editor.IModelDecorationOptions = {
  marginClassName: "alfredo-monaco-search-block",
};
const BLOCK_WITH_ACTIVE_MATCH: editor.IModelDecorationOptions = {
  marginClassName: "alfredo-monaco-search-block-active",
};

/** What the plan draws in one side's editor. */
function decorationsOn(side: ZoneEditor, plan: SearchPlan): editor.IModelDeltaDecoration[] {
  const decorations: editor.IModelDeltaDecoration[] = [];
  for (const range of plan.ranges) {
    if (range.editor !== side) continue;
    decorations.push({
      range: {
        startLineNumber: range.lineNumber,
        startColumn: range.startColumn,
        endLineNumber: range.lineNumber,
        endColumn: range.endColumn,
      },
      options: range.active ? ACTIVE_MATCH : MATCH,
    });
  }
  if (side === "original") {
    for (const { block, active } of plan.deletedBlocks) {
      decorations.push({
        range: { startLineNumber: block.firstOldLine, startColumn: 1, endLineNumber: block.lastOldLine, endColumn: 1 },
        options: active ? BLOCK_WITH_ACTIVE_MATCH : BLOCK_WITH_MATCH,
      });
    }
  }
  return decorations;
}

function sameDecorations(
  a: readonly editor.IModelDeltaDecoration[],
  b: readonly editor.IModelDeltaDecoration[],
): boolean {
  if (a === b) return true;
  if (a.length !== b.length) return false;
  return a.every((decoration, i) => {
    const other = b[i];
    return decoration.options === other.options
      && decoration.range.startLineNumber === other.range.startLineNumber
      && decoration.range.startColumn === other.range.startColumn
      && decoration.range.endLineNumber === other.range.endLineNumber
      && decoration.range.endColumn === other.range.endColumn;
  });
}

/**
 * Keeps `decorations` drawn in one side's editor.
 *
 * The diff is fetched again every few seconds and `decorations` is a new
 * list each time. A list that asks for what is already drawn changes
 * nothing; one that differs replaces what is drawn in a single step, so
 * nothing is ever seen without its highlights. An edit of the text moves
 * what is drawn along with it, and squeezes it where the edit replaces the
 * lines it is on, so after an edit the list is drawn afresh.
 */
function useSideDecorations(
  side: editor.ICodeEditor | null,
  decorations: readonly editor.IModelDeltaDecoration[],
): void {
  const wanted = useRef(decorations);
  useEffect(() => {
    wanted.current = decorations;
  });
  const draw = useRef<(() => void) | null>(null);

  useEffect(() => {
    if (!side) return;
    const collection = side.createDecorationsCollection();
    let drawn: { decorations: readonly editor.IModelDeltaDecoration[]; textVersion: number } | null = null;
    const drawWanted = () => {
      const model = side.getModel();
      if (!model) return;
      // No search, which is most of the time.
      if (wanted.current.length === 0 && collection.length === 0) return;
      const textVersion = model.getVersionId();
      if (drawn?.textVersion === textVersion && sameDecorations(drawn.decorations, wanted.current)) return;
      drawn = { decorations: wanted.current, textVersion };
      collection.set(wanted.current);
    };
    draw.current = drawWanted;
    const onEdit = side.onDidChangeModelContent(drawWanted);
    return () => {
      draw.current = null;
      onEdit.dispose();
      collection.clear();
    };
  }, [side]);

  useEffect(() => {
    draw.current?.();
  }, [side, decorations]);
}

/** The element whose scrolling moves `node` up and down the page, if there is one. */
function pageScroller(node: HTMLElement): HTMLElement | null {
  for (let parent = node.parentElement; parent; parent = parent.parentElement) {
    const { overflowY } = getComputedStyle(parent);
    if ((overflowY === "auto" || overflowY === "scroll") && parent.scrollHeight > parent.clientHeight) {
      return parent;
    }
  }
  return null;
}

/**
 * The stacked layout: scrolls the page so that part of an editor's text
 * shows, in the middle of the page's view when it fits, from its top when it
 * is taller. `top` and `bottom` are in pixels from the start of the editor's
 * text, which is where its element starts: an editor as tall as its text
 * does not scroll itself.
 */
function showInPage(side: editor.ICodeEditor, top: number, bottom: number): void {
  const host = side.getDomNode();
  const page = host && pageScroller(host);
  if (!host || !page) return;
  // Where the editor's text starts in what the page scrolls.
  const textStart = host.getBoundingClientRect().top
    - (page.getBoundingClientRect().top + page.clientTop) + page.scrollTop;
  page.scrollTop = scrollTopToShow(textStart + top, textStart + bottom, page.clientHeight);
}

/**
 * Brings the active match into view. In the fill layout the editor scrolls:
 * a line to its middle, and sideways to the match where lines do not wrap; a
 * block of deleted lines by way of the old side's editor, which is level
 * with the block and scrolls together with the new side's, to its middle, or
 * to its top when the block is taller than the editor. In the stacked layout
 * the page scrolls instead, and the editor is left alone: asked to scroll
 * while it is not yet as tall as text that has just grown, it would, and
 * then move back.
 *
 * A hunk line can be folded away: Monaco's diff ignores a change of the
 * white space at the ends of a line (`ignoreTrimWhitespace`), so lines git
 * calls changed can be in the middle of what Monaco calls unchanged. The fold
 * is opened as far as the match first.
 */
function showActiveMatch(surface: DiffSurface, layout: DiffLayout, plan: SearchPlan): void {
  const target = plan.reveal;
  if (!target) return;

  if ("block" in target) {
    const oldSide = surface.original;
    if (!oldSide) return;
    const { firstOldLine, lastOldLine } = target.block;
    surface.revealLine("original", firstOldLine);
    const top = oldSide.getTopForLineNumber(firstOldLine);
    const bottom = oldSide.getBottomForLineNumber(lastOldLine);
    if (layout === "stacked") {
      showInPage(oldSide, top, bottom);
    } else {
      const { height, horizontalScrollbarHeight } = oldSide.getLayoutInfo();
      oldSide.setScrollTop(scrollTopToShow(top, bottom, height - horizontalScrollbarHeight));
    }
    return;
  }

  const side = surface[target.editor];
  if (!side) return;
  const { lineNumber } = target;
  surface.revealLine(target.editor, lineNumber);
  // The ranges of the active match are all on its line. A match that draws
  // nothing (it counts the line's diff prefix) is shown by its line's start.
  const firstHit = plan.ranges.find((range) => range.active);
  const startColumn = firstHit?.startColumn ?? 1;
  if (layout === "stacked") {
    // The row of a wrapped line that the match starts on.
    const top = side.getTopForPosition(lineNumber, startColumn);
    showInPage(side, top, top + side.getLineHeightForPosition({ lineNumber, column: startColumn }));
  } else {
    side.revealRangeInCenter({
      startLineNumber: lineNumber,
      startColumn,
      endLineNumber: lineNumber,
      endColumn: firstHit?.endColumn ?? 1,
    });
  }
}

/**
 * Draws what the search bar finds in a file, and brings the active match
 * into view.
 *
 * Every occurrence on an added or unchanged line is highlighted on the new
 * side; one on a deleted line is highlighted on the old side where that has
 * an editor to itself (split view, a deleted file). Inline view of a changed
 * file shows deleted lines in blocks that take no highlight: the old line
 * numbers beside a block that holds a match are tinted instead. The match
 * the reader is on, or the block that holds it, has the stronger colour.
 *
 * The active match is brought into view once each time it becomes another
 * match, and once more by a new set of editors: a card the search bar has
 * just opened mounts its editors a moment later. A refresh of the diff
 * brings nothing into view.
 */
export function useSearchHighlights(surface: DiffSurface | null, options: SearchHighlightOptions): void {
  const { file, hunkLines, surfaceKind, viewMode, layout, searchQuery, activeSearchMatch } = options;
  // The match comes as a new object on every render of the list of files.
  const activeHunk = activeSearchMatch?.hunkIndex;
  const activeLine = activeSearchMatch?.lineIndex;

  const plan = useMemo(
    () => planSearch(
      file,
      hunkLines,
      searchQuery,
      activeHunk === undefined || activeLine === undefined ? null : { hunkIndex: activeHunk, lineIndex: activeLine },
      surfaceKind,
      viewMode,
    ),
    [file, hunkLines, searchQuery, activeHunk, activeLine, surfaceKind, viewMode],
  );

  const oldSideDecorations = useMemo(() => decorationsOn("original", plan), [plan]);
  const newSideDecorations = useMemo(() => decorationsOn("modified", plan), [plan]);
  useSideDecorations(surface?.original ?? null, oldSideDecorations);
  useSideDecorations(surface?.modified ?? null, newSideDecorations);

  // Read when the match is shown, so a refresh of the diff shows nothing again.
  const latestPlan = useRef(plan);
  useEffect(() => {
    latestPlan.current = plan;
  });

  useEffect(() => {
    if (!surface || activeHunk === undefined || activeLine === undefined) return;
    let frame = 0;
    // On the next frame, not now: by then Monaco has folded the unchanged
    // lines of a diff it has just worked out and placed its own zones.
    const stopWaiting = afterFirstDiff(surface, () => {
      frame = requestAnimationFrame(() => showActiveMatch(surface, layout, latestPlan.current));
    });
    return () => {
      stopWaiting();
      cancelAnimationFrame(frame);
    };
  }, [surface, layout, activeHunk, activeLine]);
}
