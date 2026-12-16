import { useEffect, useRef } from "react";
import type { DiffSurface } from "../../../services/monaco/diffSurface";
import type { DiffLayout } from "../../../services/monaco/renderer";
import type { LineZone } from "./useLineZones";

/**
 * Brings a zone into view when the reader jumps to what is in it. In the
 * fill layout the editor scrolls the zone's line to its middle; in the
 * stacked layout the page scrolls the zone to its middle.
 *
 * `request` names the jump: each new value is answered once, when `zone` and
 * its element `node` are there, and not again when the diff refreshes. `null`
 * asks for nothing. A new set of editors answers the same jump again.
 */
export function useZoneReveal(
  surface: DiffSurface | null,
  layout: DiffLayout,
  request: number | null,
  zone: LineZone | null,
  node: HTMLElement | undefined,
): void {
  const answered = useRef<{ surface: DiffSurface; request: number } | null>(null);
  const editor = zone?.editor;
  const line = zone?.afterLineNumber;

  useEffect(() => {
    if (request === null) {
      answered.current = null;
      return;
    }
    if (!surface || editor === undefined || line === undefined || !node) return;
    if (answered.current?.surface === surface && answered.current.request === request) return;

    let frame = 0;
    // On the next frame, not now: by then Monaco has folded the unchanged
    // lines of a diff it has just worked out, the folds over the zones' lines
    // are open again (`useLineZones`), and a zone just added has its place.
    const revealOnNextFrame = () => {
      frame = requestAnimationFrame(() => {
        answered.current = { surface, request };
        surface.revealLine(editor, line);
        if (layout === "fill") {
          // A zone before the first line follows line 0, which is no line.
          surface[editor]?.revealLineInCenter(Math.max(1, line));
        } else {
          node.scrollIntoView({ block: "center" });
        }
      });
    };

    // Until the first diff is worked out nothing is folded. Scrolling then
    // would be undone when the folds appear: Monaco keeps the view where it
    // is by its first line, and that line is most often one that gets folded.
    const diffEditor = surface.diffEditor;
    if (!diffEditor || diffEditor.getLineChanges() !== null) {
      revealOnNextFrame();
      return () => cancelAnimationFrame(frame);
    }
    const firstDiff = diffEditor.onDidUpdateDiff(() => {
      if (diffEditor.getLineChanges() === null) return;
      firstDiff.dispose();
      revealOnNextFrame();
    });
    return () => {
      firstDiff.dispose();
      cancelAnimationFrame(frame);
    };
  }, [surface, layout, request, editor, line, node]);
}
