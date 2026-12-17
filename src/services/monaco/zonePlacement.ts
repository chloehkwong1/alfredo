import type { DiffViewMode } from "../../types";
import type { SurfaceKind } from "./decorations";
import { deletedBlockFor } from "./hunkLines";
import type { HunkLineIndex } from "./hunkLines";

/** The editor a zone goes in: the old side's or the new side's. */
export type ZoneEditor = "original" | "modified";

/**
 * What one line has on it (its comments, its PR threads), and where that is
 * drawn: in a zone after `afterLineNumber` of `editor`.
 */
export interface PlacedGroup<T> {
  /** The `${side}:${line}` the items are on. */
  key: string;
  editor: ZoneEditor;
  /** 0 puts the zone before the first line. */
  afterLineNumber: number;
  /** The old-side line to name with the items; `null` when they sit under their own line. */
  oldLineLabel: number | null;
  /** The items are on a deleted line that inline view draws inside a block
   *  of deleted lines: they go directly above the block. */
  beforeDeletedBlock: boolean;
  items: T[];
}

type Placement = Omit<PlacedGroup<never>, "key" | "items">;

function underOwnLine(editor: ZoneEditor, line: number): Placement {
  return { editor, afterLineNumber: line, oldLineLabel: null, beforeDeletedBlock: false };
}

function placeLine(
  side: string,
  line: number,
  index: HunkLineIndex,
  surfaceKind: SurfaceKind,
  viewMode: DiffViewMode,
  lineCounts: { original: number; modified: number },
): Placement | null {
  if (side === "new") {
    // A deleted file has no new side.
    if (surfaceKind === "original-only" || line > lineCounts.modified) return null;
    return underOwnLine("modified", line);
  }
  // An added file has no old side.
  if (surfaceKind === "modified-only") return null;
  // The old side has an editor of its own: split view's left one, or the one
  // editor of a deleted file.
  if (surfaceKind === "original-only" || viewMode === "side-by-side") {
    return line > lineCounts.original ? null : underOwnLine("original", line);
  }
  // Inline view of a changed file shows the new side only. An unchanged line
  // is on it too, under its new number.
  const sameLineOnNewSide = index.contextNewLineForOld.get(line);
  if (sameLineOnNewSide !== undefined) return underOwnLine("modified", sameLineOnNewSide);
  // A deleted line is inside a block Monaco draws after a new-side line. Its
  // items go between that line and the block, not under the block: inline
  // view shows the old line numbers in a second editor beside this one, and
  // Monaco makes room there for a zone right under the same line, above the
  // deleted lines, wherever the zone is among the zones after that line.
  // Under the block, the old numbers would stand beside the items.
  const block = deletedBlockFor(index, line);
  if (!block) return null;
  return { editor: "modified", afterLineNumber: block.afterNewLine, oldLineLabel: line, beforeDeletedBlock: true };
}

/**
 * Where the things on a file's lines are drawn in the Monaco diff.
 *
 * `byLine` is keyed `${"old" | "new"}:${line}`. A line with nothing on it
 * gets no group, and neither does a line the view cannot show: one past the
 * end of its side, a side the file does not have, and in inline view an
 * old-side line that is in no hunk.
 *
 * Groups come back in reading order: the old side's editor first, then by
 * line, then by old line (so the groups above one block of deleted lines are
 * in the order of the block's lines, after the group of the line they follow).
 */
export function placeLineItems<T>(
  byLine: ReadonlyMap<string, T[]>,
  index: HunkLineIndex,
  surfaceKind: SurfaceKind,
  viewMode: DiffViewMode,
  lineCounts: { original: number; modified: number },
): PlacedGroup<T>[] {
  const placed: { group: PlacedGroup<T>; oldLine: number }[] = [];
  for (const [key, items] of byLine) {
    if (items.length === 0) continue;
    const [side, lineText] = key.split(":");
    const line = Number(lineText);
    const placement = placeLine(side, line, index, surfaceKind, viewMode, lineCounts);
    if (placement) {
      placed.push({ group: { key, ...placement, items }, oldLine: side === "old" ? line : 0 });
    }
  }
  placed.sort((a, b) =>
    (a.group.editor === b.group.editor ? 0 : a.group.editor === "original" ? -1 : 1)
    || a.group.afterLineNumber - b.group.afterLineNumber
    || a.oldLine - b.oldLine);
  return placed.map(({ group }) => group);
}

// Monaco's own zones in a diff editor (the block of deleted lines in inline
// view, the filler that keeps the two sides level, the "hidden lines" bar)
// set no ordinal, so they sort at the default, 10000 (`_getZoneOrdinal`,
// `viewParts/viewZones/viewZones.js`). Monaco draws the zones after one line lowest
// ordinal first, and takes its own out and puts them back whenever the diff
// or a zone changes, so a zone with the same ordinal would end up above them
// one time and below them the next.
//
// Every group goes above Monaco's zones, and the groups before a block are
// in the order of their old lines. An ordinal is a 32-bit whole number
// (Monaco does `ordinal | 0`), so they start far enough below 10000 to leave
// two for each line of any file there could be.
const FIRST_ORDINAL = -(2 ** 30);

/**
 * The `ordinal` that keeps a group's zone in its place among the zones after
 * the same line, Monaco's own included: a line's own group first (the new
 * side's before the old side's, where inline view shows an unchanged line
 * once for both), then the groups of the deleted lines in the block Monaco
 * draws after that line, by old line, then Monaco's zones.
 *
 * Ordinals here are even, which leaves the odd one below each for a second
 * kind of zone that goes above this one on the same line.
 */
export function zoneOrdinal(group: PlacedGroup<unknown>): number {
  if (group.beforeDeletedBlock) return FIRST_ORDINAL + 4 + 2 * group.oldLineLabel!;
  return group.key.startsWith("old:") ? FIRST_ORDINAL + 2 : FIRST_ORDINAL;
}

/**
 * The one number a group's line goes by where old and new lines are counted
 * together, as the rows of a unified diff are: the line's new-side number
 * where it has one (an unchanged line has both), else its old one. It does
 * not change between inline and split view.
 */
export function rowLineNumber(group: PlacedGroup<unknown>, index: HunkLineIndex): number {
  const [side, lineText] = group.key.split(":");
  const line = Number(lineText);
  return side === "new" ? line : index.contextNewLineForOld.get(line) ?? line;
}

/**
 * The group on the row with that number. A deleted line and an added one can
 * have the same number: the new side's group is the one then.
 */
export function groupAtRow<T>(
  groups: readonly PlacedGroup<T>[],
  index: HunkLineIndex,
  rowLine: number,
): PlacedGroup<T> | null {
  const onRow = groups.filter((group) => rowLineNumber(group, index) === rowLine);
  return onRow.find((group) => group.key.startsWith("new:")) ?? onRow[0] ?? null;
}

/**
 * How far down to scroll a view `viewHeight` tall so that the block from
 * `top` to `bottom` shows: in the middle of the view when it fits, from its
 * top when it is taller than the view. All in pixels from the start of the text.
 */
export function scrollTopToShow(top: number, bottom: number, viewHeight: number): number {
  const spare = Math.max(0, viewHeight - (bottom - top));
  return Math.max(0, Math.round(top - spare / 2));
}
