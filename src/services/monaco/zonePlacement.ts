import type { DiffViewMode } from "../../types";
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
  /** The old-side line to name above the items; `null` when they sit under their own line. */
  oldLineLabel: number | null;
  /** The items are on a deleted line that inline view draws inside a block
   *  of deleted lines: they go under the block. */
  underDeletedBlock: boolean;
  items: T[];
}

type Placement = Omit<PlacedGroup<never>, "key" | "items">;

function underOwnLine(editor: ZoneEditor, line: number): Placement {
  return { editor, afterLineNumber: line, oldLineLabel: null, underDeletedBlock: false };
}

function placeLine(
  side: string,
  line: number,
  index: HunkLineIndex,
  surfaceKind: "diff" | "modified-only" | "original-only",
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
  // A deleted line is inside a block Monaco draws after a new-side line.
  const block = deletedBlockFor(index, line);
  if (!block) return null;
  return { editor: "modified", afterLineNumber: block.afterNewLine, oldLineLabel: line, underDeletedBlock: true };
}

/**
 * Where the things on a file's lines are drawn in the Monaco diff.
 *
 * `byLine` is keyed `${"old" | "new"}:${line}`. A line the view cannot show
 * gets no group: one past the end of its side, a side the file does not have,
 * and in inline view an old-side line that is in no hunk.
 *
 * Groups come back in reading order: the old side's editor first, then by
 * line, then by old line (so the groups under one block of deleted lines
 * follow the block's lines, after the group of the line above the block).
 */
export function placeLineItems<T>(
  byLine: ReadonlyMap<string, T[]>,
  index: HunkLineIndex,
  surfaceKind: "diff" | "modified-only" | "original-only",
  viewMode: DiffViewMode,
  lineCounts: { original: number; modified: number },
): PlacedGroup<T>[] {
  const placed: { group: PlacedGroup<T>; oldLine: number }[] = [];
  for (const [key, items] of byLine) {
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

// Monaco gives each of its own zones in a diff editor ordinal 10000: the
// block of deleted lines in inline view, the filler that keeps the two sides
// level, the "hidden lines" bar. It draws the zones after one line lowest
// ordinal first, and takes its own out and puts them back whenever the diff
// or a zone changes, so a zone with the same ordinal would end up above them.
const MONACO_ZONE_ORDINAL = 10000;

/**
 * The `ordinal` that keeps a group's zone in its place among the zones after
 * the same line, Monaco's own included: a line's own group first (the new
 * side's before the old side's, where inline view shows an unchanged line
 * once for both), then Monaco's zones, then the groups of the deleted lines
 * in Monaco's block, by old line.
 *
 * Ordinals here are even, which leaves the odd one below each for a second
 * kind of zone that goes above this one on the same line.
 */
export function zoneOrdinal(group: PlacedGroup<unknown>): number {
  if (group.underDeletedBlock) return MONACO_ZONE_ORDINAL + 2 * group.oldLineLabel!;
  return group.key.startsWith("old:") ? 2 : 0;
}
