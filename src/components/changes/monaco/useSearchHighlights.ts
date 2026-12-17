import { useEffect, useMemo, useRef } from "react";
import type { editor } from "monaco-editor";
import type { DiffFile } from "../../../types";
import type { ActiveSearchMatchInFile } from "../../../hooks/useDiffSearch";
import { isTypingTarget } from "../../../lib/typingTarget";
import type { SurfaceKind } from "../../../services/monaco/decorations";
import { afterFirstDiff } from "../../../services/monaco/diffSurface";
import type { DiffSurface, MonacoDiffMode } from "../../../services/monaco/diffSurface";
import type { HunkLineIndex } from "../../../services/monaco/hunkLines";
import { PAGE_OF_CARDS } from "../../../services/monaco/renderer";
import type { DiffLayout } from "../../../services/monaco/renderer";
import { planSearch } from "../../../services/monaco/searchDecorations";
import type { SearchPlan } from "../../../services/monaco/searchDecorations";
import { scrollTopToShow } from "../../../services/monaco/zonePlacement";
import type { ZoneEditor } from "../../../services/monaco/zonePlacement";

export interface SearchHighlightOptions {
  file: DiffFile;
  hunkLines: HunkLineIndex;
  surfaceKind: SurfaceKind;
  viewMode: MonacoDiffMode;
  layout: DiffLayout;
  /** What is in the search bar, as it is typed. */
  searchQuery: string;
  /** The match the reader is on, by hunk and line as the search bar numbers
   *  them; `null` when it is in another file. */
  activeSearchMatch: ActiveSearchMatchInFile | null;
  /** Holds the request for the active match that has been answered, by its
   *  `searchMatchKey`. Owned by what outlives the editors (the file's card),
   *  so that new editors for the same match do not scroll to it again. */
  answeredSearchMatch: React.MutableRefObject<string | null>;
}

/**
 * Names one request to bring a match into view: the match among its file's
 * matches, and which of the reader's requests to be taken to a match it
 * answers. The same match asked for again is another request.
 */
export function searchMatchKey(match: ActiveSearchMatchInFile): string {
  return `${match.revealRequest}:${match.hunkIndex}:${match.lineIndex}`;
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
// a deleted line that holds a match is marked on its old line number: a
// decoration on the old side's model, which a new diff and a change of view
// leave alone.
const DELETED_LINE_WITH_MATCH: editor.IModelDecorationOptions = {
  marginClassName: "alfredo-monaco-search-deleted-line",
};
const DELETED_LINE_WITH_ACTIVE_MATCH: editor.IModelDecorationOptions = {
  marginClassName: "alfredo-monaco-search-deleted-line-active",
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
    for (const { hitOldLines, activeOldLine } of plan.deletedBlocks) {
      for (const line of hitOldLines) {
        decorations.push({
          range: { startLineNumber: line, startColumn: 1, endLineNumber: line, endColumn: 1 },
          options: line === activeOldLine ? DELETED_LINE_WITH_ACTIVE_MATCH : DELETED_LINE_WITH_MATCH,
        });
      }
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

/** Rows of an editor's text, in pixels from the start of the text. */
interface Rows {
  top: number;
  bottom: number;
}

// The stacked layout's reveal follows the match for up to this many frames
// (half a second at 60 a second), and stops once nothing has moved for this
// many frames in a row. One still frame is not enough: a zone's height, an
// editor's and a card's each reach the page a frame or more after what
// caused them.
const FRAMES_TO_SETTLE = 30;
const FRAMES_STILL = 3;

// The keys that scroll a page when no text field takes them.
const SCROLL_KEYS: ReadonlySet<string> = new Set(["ArrowUp", "ArrowDown", "PageUp", "PageDown", "Home", "End", " "]);

/**
 * The stacked layout: scrolls the page of cards so that rows of an editor's
 * text show, in the middle of the page's view when they fit, from their top
 * when they are taller, and keeps them there until the page has settled. A
 * card that has just opened is still finding its height, and the cards the
 * scroll brings near the view mount their editors; until then the page may
 * be too short to scroll as far as asked, and the rows move after it has.
 *
 * `rows` is measured again on every frame. The editor's text starts where
 * its element does: an editor as tall as its text does not scroll itself.
 *
 * The page stops following the rows as soon as the reader scrolls it by
 * hand: with the wheel, a finger, or a key that scrolls. From then on where
 * the page is, is theirs. Returns the way to stop following from outside.
 */
function settleInPage(
  side: editor.ICodeEditor,
  rows: () => Rows,
  onNextFrame: (step: () => void) => void,
): () => void {
  const host = side.getDomNode();
  // The element that scrolls the cards, which `ChangesView` marks. Not found
  // by its overflow: a card's body scrolls sideways, which makes it count as
  // one that scrolls up and down too.
  const page = host?.closest<HTMLElement>(PAGE_OF_CARDS);
  if (!host || !page) return () => {};

  let following = true;
  const stopFollowing = () => {
    following = false;
    page.removeEventListener("wheel", stopFollowing);
    page.removeEventListener("touchmove", stopFollowing);
    window.removeEventListener("keydown", onKeyDown, true);
  };
  // A key typed into a text field (a space in the search bar) scrolls nothing.
  const onKeyDown = (e: KeyboardEvent) => {
    if (SCROLL_KEYS.has(e.key) && !isTypingTarget(e.target)) stopFollowing();
  };
  // The page scrolls itself with these, so they reach it from any card.
  page.addEventListener("wheel", stopFollowing, { passive: true });
  page.addEventListener("touchmove", stopFollowing, { passive: true });
  // Before anything on the way down can stop the key.
  window.addEventListener("keydown", onKeyDown, true);

  let last: { rowsStart: number; pageHeight: number } | null = null;
  let stillFrames = 0;
  const centre = (framesLeft: number) => {
    if (!following) return;
    const { top, bottom } = rows();
    // Where the editor's text starts in what the page scrolls.
    const textStart = host.getBoundingClientRect().top
      - (page.getBoundingClientRect().top + page.clientTop) + page.scrollTop;
    const now = { rowsStart: Math.round(textStart + top), pageHeight: page.scrollHeight };
    stillFrames = last?.rowsStart === now.rowsStart && last.pageHeight === now.pageHeight ? stillFrames + 1 : 0;
    last = now;
    page.scrollTop = scrollTopToShow(textStart + top, textStart + bottom, page.clientHeight);
    if (framesLeft > 0 && stillFrames < FRAMES_STILL) onNextFrame(() => centre(framesLeft - 1));
    else stopFollowing();
  };
  centre(FRAMES_TO_SETTLE);
  return stopFollowing;
}

/**
 * Brings the active match into view. In the fill layout the editor scrolls:
 * a line to its middle, and sideways to the match where lines do not wrap; a
 * deleted line of inline view by way of the old side's editor, which is level
 * with the block the line is drawn in and scrolls together with the new
 * side's. In the stacked layout the page scrolls instead (`settleInPage`),
 * and the editor is left alone: asked to scroll while it is not yet as tall
 * as text that has just grown, it would, and then move back.
 *
 * A fold over the match is opened as far as the match first. Monaco works out
 * its own diff, which need not agree with git's hunks line for line, so a
 * hunk line is not certain to be outside every fold.
 *
 * Returns the way to stop the page following the match (`settleInPage`).
 */
function showActiveMatch(
  surface: DiffSurface,
  layout: DiffLayout,
  plan: SearchPlan,
  onNextFrame: (step: () => void) => void,
): () => void {
  const nothingToStop = () => {};
  const target = plan.reveal;
  if (!target) return nothingToStop;

  if ("block" in target) {
    const oldSide = surface.original;
    if (!oldSide) return nothingToStop;
    // The deleted line the match is on. A match that marks no line (it counts
    // the line's diff prefix) is shown by the whole block.
    const hitLine = plan.deletedBlocks.find((hits) => hits.block === target.block)?.activeOldLine;
    const firstLine = hitLine ?? target.block.firstOldLine;
    const lastLine = hitLine ?? target.block.lastOldLine;
    surface.revealLine("original", firstLine);
    const rows = () => ({
      top: oldSide.getTopForLineNumber(firstLine),
      bottom: oldSide.getBottomForLineNumber(lastLine),
    });
    if (layout === "stacked") return settleInPage(oldSide, rows, onNextFrame);
    const { top, bottom } = rows();
    const { height, horizontalScrollbarHeight } = oldSide.getLayoutInfo();
    oldSide.setScrollTop(scrollTopToShow(top, bottom, height - horizontalScrollbarHeight));
    return nothingToStop;
  }

  const side = surface[target.editor];
  if (!side) return nothingToStop;
  const { lineNumber } = target;
  surface.revealLine(target.editor, lineNumber);
  // The ranges of the active match are all on its line. A match that draws
  // nothing (it counts the line's diff prefix) is shown by its line's start.
  const firstHit = plan.ranges.find((range) => range.active);
  const startColumn = firstHit?.startColumn ?? 1;
  if (layout === "stacked") {
    return settleInPage(side, () => {
      // The row of a wrapped line that the match starts on.
      const top = side.getTopForPosition(lineNumber, startColumn);
      return { top, bottom: top + side.getLineHeightForPosition({ lineNumber, column: startColumn }) };
    }, onNextFrame);
  }
  side.revealRangeInCenter({
    startLineNumber: lineNumber,
    startColumn,
    endLineNumber: lineNumber,
    endColumn: firstHit?.endColumn ?? 1,
  });
  return nothingToStop;
}

/**
 * Draws what the search bar finds in a file, and brings the active match
 * into view.
 *
 * Every occurrence on an added or unchanged line is highlighted on the new
 * side; one on a deleted line is highlighted on the old side where that has
 * an editor to itself (split view, a deleted file). Inline view of a changed
 * file shows deleted lines in blocks that take no highlight: the old line
 * number beside a deleted line that holds a match is tinted instead. The
 * match the reader is on has the stronger colour, whichever way it is drawn.
 *
 * The active match is brought into view once each time it becomes another
 * match, and once more each time the reader asks to be taken to a match
 * (`searchMatchKey`), which Enter in the search bar does even where there is
 * only the one: by the editors there are then, or by the first there are
 * after it (a card the search bar has just opened mounts its editors a
 * moment later). `answeredSearchMatch` remembers that it has been, so editors
 * that mount for the same request later scroll nothing, and neither does a
 * refresh of the diff.
 */
export function useSearchHighlights(surface: DiffSurface | null, options: SearchHighlightOptions): void {
  const {
    file,
    hunkLines,
    surfaceKind,
    viewMode,
    layout,
    searchQuery,
    activeSearchMatch,
    answeredSearchMatch,
  } = options;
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

  const request = activeSearchMatch ? searchMatchKey(activeSearchMatch) : null;
  useEffect(() => {
    if (!surface || request === null || answeredSearchMatch.current === request) return;
    let frame = 0;
    const onNextFrame = (step: () => void) => {
      frame = requestAnimationFrame(step);
    };
    // On the next frame, not now: by then Monaco has folded the unchanged
    // lines of a diff it has just worked out and placed its own zones.
    let stopFollowing = () => {};
    const stopWaiting = afterFirstDiff(surface, () => onNextFrame(() => {
      answeredSearchMatch.current = request;
      stopFollowing = showActiveMatch(surface, layout, latestPlan.current, onNextFrame);
    }));
    return () => {
      stopWaiting();
      cancelAnimationFrame(frame);
      stopFollowing();
    };
  }, [surface, layout, request, answeredSearchMatch]);
}
