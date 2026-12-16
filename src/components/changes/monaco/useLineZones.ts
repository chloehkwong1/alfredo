import { useEffect, useMemo, useRef, useState } from "react";
import type { editor } from "monaco-editor";
import type { DiffSurface } from "../../../services/monaco/diffSurface";
import { ViewZoneRegistry } from "../../../services/monaco/viewZones";
import type { ZoneEditor } from "../../../services/monaco/zonePlacement";

/** A block to draw under a line of the diff, between that line and the next. */
export interface LineZone {
  /** Names the zone from one render to the next, among all the zones of the file. */
  key: string;
  editor: ZoneEditor;
  /** 0 puts the zone before the first line. */
  afterLineNumber: number;
  /** Its place among the zones after the same line, lowest first (`zoneOrdinal`). */
  ordinal?: number;
}

const NO_NODES: ReadonlyMap<string, HTMLElement> = new Map();

/** Keeps `zones` in one side's editor; gives each zone's element by its key. */
function useSideZones(
  side: editor.ICodeEditor | null,
  zones: LineZone[],
): ReadonlyMap<string, HTMLElement> {
  const [nodes, setNodes] = useState(NO_NODES);
  const registry = useRef<ViewZoneRegistry | null>(null);

  useEffect(() => {
    if (!side) return;
    const created = new ViewZoneRegistry(side, () => setNodes(created.nodes()));
    registry.current = created;
    return () => {
      registry.current = null;
      created.dispose();
      setNodes(NO_NODES);
    };
  }, [side]);

  // The diff is fetched again every few seconds and `zones` is a new list
  // each time. A list that asks for what is already there changes nothing.
  useEffect(() => {
    registry.current?.sync(zones);
  }, [side, zones]);

  return nodes;
}

/**
 * Draws a zone under each of the given lines of a diff and returns each
 * zone's element by its key, for the caller to fill:
 * `createPortal(content, nodes.get(key))`. A zone is as tall as what is put
 * in it, and stays the same element for as long as its key is in `zones`, so
 * its content keeps its state through every refresh of the diff.
 *
 * A zone on a line that is folded away with the unchanged lines around it
 * opens the fold as far as the line, and again whenever the fold closes,
 * whatever closed it: a fold never stays closed over a zone's line.
 */
export function useLineZones(
  surface: DiffSurface | null,
  zones: readonly LineZone[],
): ReadonlyMap<string, HTMLElement> {
  const originalZones = useMemo(() => zones.filter((zone) => zone.editor === "original"), [zones]);
  const modifiedZones = useMemo(() => zones.filter((zone) => zone.editor === "modified"), [zones]);
  const originalNodes = useSideZones(surface?.original ?? null, originalZones);
  const modifiedNodes = useSideZones(surface?.modified ?? null, modifiedZones);

  useEffect(() => {
    if (!surface) return;
    for (const zone of zones) surface.revealLine(zone.editor, zone.afterLineNumber);
  }, [surface, zones]);

  // Read when a fold closes, so a refresh of the diff re-subscribes nothing.
  const latestZones = useRef(zones);
  useEffect(() => {
    latestZones.current = zones;
  });

  // A fold never stays closed over a zone's line. Folds close when a new diff
  // makes new ones, when "Show diffs only" comes back on, and when the reader
  // drags a fold's handle back over lines it had opened; each time, the line
  // is shown again. Both sides fold the same lines at the same time, and an
  // editor that is not one side of a diff folds nothing.
  const foldingSide = surface?.modified ?? null;
  useEffect(() => {
    if (!surface || !foldingSide) return;
    let queued = false;
    let disposed = false;
    const listener = foldingSide.onDidChangeHiddenAreas(() => {
      if (queued) return;
      queued = true;
      // Monaco is in the middle of folding when it says so: wait until it is done.
      queueMicrotask(() => {
        queued = false;
        if (disposed) return;
        for (const zone of latestZones.current) surface.revealLine(zone.editor, zone.afterLineNumber);
      });
    });
    return () => {
      disposed = true;
      listener.dispose();
    };
  }, [surface, foldingSide]);

  return useMemo(() => new Map([...originalNodes, ...modifiedNodes]), [originalNodes, modifiedNodes]);
}
