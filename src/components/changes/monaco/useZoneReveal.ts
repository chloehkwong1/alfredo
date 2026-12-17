import { useEffect } from "react";
import type { editor } from "monaco-editor";
import { afterFirstDiff } from "../../../services/monaco/diffSurface";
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

/** A jump to what is in a zone. */
export interface ZoneJump {
  /** Names the jump: each new value is answered once. `null` asks for nothing. */
  request: number | null;
  /** Holds the request that has been answered. Owned by what outlives the
   *  editors (the file's card, which also clears it when the request goes),
   *  so that new editors for the same jump do not scroll to it again. */
  answered: React.MutableRefObject<number | null>;
  /** The zone to show, and its element once it is drawn. */
  zone: LineZone | null;
  node: HTMLElement | undefined;
}

/**
 * Brings a zone into view when the reader jumps to what is in it. In the
 * fill layout the editor scrolls to the zone's line and the zone
 * (`showLineAndZone`); in the stacked layout the page scrolls the zone to
 * its middle. Either way it waits until the zone is as tall as its content:
 * before that, where things are is not where they will be.
 *
 * A jump is answered once, when its zone and the zone's element are there:
 * not again when the diff refreshes, and not by the editors that mount when
 * the card is closed and opened again, shows its diff again after the
 * rendered file, or changes layout.
 */
export function useZoneReveal(surface: DiffSurface | null, layout: DiffLayout, jump: ZoneJump): void {
  const { request, answered, zone, node } = jump;
  const editor = zone?.editor;
  const line = zone?.afterLineNumber;

  useEffect(() => {
    if (request === null || answered.current === request) return;
    if (!surface || editor === undefined || line === undefined || !node) return;
    const side = surface[editor];
    if (!side) return;

    let frame = 0;
    const onNextFrame = (step: () => void) => {
      frame = requestAnimationFrame(step);
    };

    const showWhenFitted = (framesLeft: number) => onNextFrame(() => {
      if (framesLeft > 0 && !isFitted(node)) {
        showWhenFitted(framesLeft - 1);
        return;
      }
      answered.current = request;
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

    const stopWaiting = afterFirstDiff(surface, reveal);
    return () => {
      stopWaiting();
      cancelAnimationFrame(frame);
    };
  }, [surface, layout, request, answered, editor, line, node]);
}
