import { useEffect, useRef } from "react";
import type { editor } from "monaco-editor";
import type { DiffSurface } from "../../../services/monaco/diffSurface";
import type { DiffLayout } from "../../../services/monaco/renderer";
import { scrollTopToShow } from "../../../services/monaco/zonePlacement";
import type { LineZone } from "./useLineZones";

// How many frames a reveal waits for the zone to be as tall as what is in
// it. It takes a few: Monaco draws a zone that has come into view on the
// next frame, its content is measured once it is drawn, and Monaco draws the
// zone at its new height a frame after that. The limit is for a zone that
// never gets there (an editor that is not on screen).
const FRAMES_TO_FIT = 20;

/**
 * Whether Monaco has drawn the zone as tall as its content. The zone's
 * element is as tall as what is in it at once; the frame around it, which
 * Monaco sizes (`viewZones.ts`), follows once the content has been measured.
 * A zone Monaco has scrolled out of view is not drawn at all.
 */
function isFitted(node: HTMLElement): boolean {
  const frame = node.parentElement;
  return node.offsetParent !== null
    && frame !== null
    && frame.offsetHeight === Math.ceil(node.getBoundingClientRect().height);
}

/**
 * Scrolls an editor so that a line and the zone under it show: the two in
 * the middle of the editor when they fit in it, else the line at the top, so
 * that what the zone holds shows from its start.
 */
function showLineAndZone(side: editor.ICodeEditor, line: number, node: HTMLElement): void {
  const host = side.getDomNode();
  if (!host) return;
  const zone = node.getBoundingClientRect();
  // Where the zone starts in the editor's text, however far that is scrolled.
  const zoneTop = zone.top - host.getBoundingClientRect().top + side.getScrollTop();
  // A zone before the first line follows line 0, which is no line.
  const top = line >= 1 ? side.getTopForLineNumber(line) : zoneTop;
  const { height, horizontalScrollbarHeight } = side.getLayoutInfo();
  side.setScrollTop(scrollTopToShow(top, zoneTop + zone.height, height - horizontalScrollbarHeight));
}

/**
 * Brings a zone into view when the reader jumps to what is in it. In the
 * fill layout the editor scrolls to the zone's line and the zone
 * (`showLineAndZone`); in the stacked layout the page scrolls the zone to
 * its middle. Either way it waits until the zone is as tall as its content:
 * before that, where things are is not where they will be.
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
    const side = surface[editor];
    if (!side) return;
    if (answered.current?.surface === surface && answered.current.request === request) return;

    let frame = 0;
    const onNextFrame = (step: () => void) => {
      frame = requestAnimationFrame(step);
    };

    const showWhenFitted = (framesLeft: number) => onNextFrame(() => {
      if (framesLeft > 0 && !isFitted(node)) {
        showWhenFitted(framesLeft - 1);
        return;
      }
      answered.current = { surface, request };
      if (layout === "stacked") {
        node.scrollIntoView({ block: "center" });
      } else if (node.offsetParent !== null) {
        showLineAndZone(side, line, node);
      }
    });

    // On the next frame, not now: by then Monaco has folded the unchanged
    // lines of a diff it has just worked out, the folds over the zones' lines
    // are open again (`useLineZones`), and a zone just added has its place.
    const reveal = () => onNextFrame(() => {
      surface.revealLine(editor, line);
      // Monaco draws only the zones in view, and only a zone that is drawn
      // can be measured: one that is out of view is first brought into it.
      if (layout === "fill" && node.offsetParent === null) {
        side.revealLineInCenter(Math.max(1, line));
      }
      showWhenFitted(FRAMES_TO_FIT);
    });

    // Until the first diff is worked out nothing is folded. Scrolling then
    // would be undone when the folds appear: Monaco keeps the view where it
    // is by its first line, and that line is most often one that gets folded.
    const diffEditor = surface.diffEditor;
    if (!diffEditor || diffEditor.getLineChanges() !== null) {
      reveal();
      return () => cancelAnimationFrame(frame);
    }
    const firstDiff = diffEditor.onDidUpdateDiff(() => {
      if (diffEditor.getLineChanges() === null) return;
      firstDiff.dispose();
      reveal();
    });
    return () => {
      firstDiff.dispose();
      cancelAnimationFrame(frame);
    };
  }, [surface, layout, request, editor, line, node]);
}
