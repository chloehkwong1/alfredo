import type { editor, IDisposable } from "monaco-editor";

/** A zone to keep in an editor. `key` names it from one `sync` to the next. */
export interface ViewZoneRequest {
  key: string;
  /** The line the zone goes under; 0 puts it before the first line. */
  afterLineNumber: number;
  /** Its place among the zones after the same line, lowest first. Monaco's
   *  own zones in a diff editor have 10000, which is also the default. */
  ordinal?: number;
}

// The element Monaco positions, and the element inside it that holds the
// zone's content. Monaco sets the outer one's top and height itself, so the
// content's own height can only be read from an element inside. Both are
// styled in `globals.css`.
const ZONE_FRAME_CLASS = "alfredo-monaco-zone-frame";
export const ZONE_CLASS = "alfredo-monaco-zone";

// A zone's height until its content has been measured: about one short
// comment. Monaco draws no zone that is off screen, so in an editor that
// scrolls a zone keeps this height until it first comes into view.
const UNMEASURED_HEIGHT_PX = 60;

// A right-click that reaches the editor takes the focus to the editor's own
// input and moves its cursor, even with its context menu off
// (`contextmenu.js`, `_onContextMenu`). A zone keeps its right-clicks: the
// browser's menu then acts on the text field that was clicked.
const keepFromEditor = (event: Event) => event.stopPropagation();

interface Zone {
  id: string;
  /** What Monaco was given. `layoutZone` makes it read the line and the height again. */
  spec: editor.IViewZone;
  content: HTMLElement;
}

/**
 * Keeps a set of view zones in one editor: blocks Monaco draws between two
 * lines, each as tall as its content.
 *
 * The registry makes each zone's element and Monaco places it; what goes in
 * it is the caller's, put into the element `nodes()` gives for the zone's key
 * (a React portal). The element says which zone it is: its `data-zone-key`
 * is the key. A `sync` with nothing new touches nothing, so a zone's content
 * keeps its state and its focus for as long as the zone is asked for.
 *
 * Clicks, text selection and typing inside a zone are the content's own:
 * Monaco leaves the mouse alone there (`suppressMouseDown: false`), and the
 * stylesheet lifts a zone above the editor's lines, which would otherwise
 * cover it. Keys typed in a zone still pass the editor on their way to the
 * window, as those typed in its find box would: its commands that act on the
 * text want the focus in the text. Mouse events pass it too, and one of its
 * listeners cannot take an SVG element as their target, so the stylesheet
 * keeps the mouse off the icons in a zone.
 *
 * A zone shows even where the line after it is folded away.
 */
export class ViewZoneRegistry {
  private readonly zones = new Map<string, Zone>();
  private contentByKey: ReadonlyMap<string, HTMLElement> = new Map();
  private readonly contentSizes = new ResizeObserver(() => this.fitHeights());
  private readonly listeners: IDisposable[];

  /** `onChange` is called when `nodes()` has changed. */
  constructor(
    private readonly editor: editor.ICodeEditor,
    private readonly onChange: () => void,
  ) {
    this.listeners = [
      // Monaco moves a zone along with its line when lines are added or
      // removed above it. These zones belong to line numbers, not to the
      // text that was on them, so each goes back under its own.
      editor.onDidChangeModelContent(() => this.layout([...this.zones.values()])),
      editor.onDidLayoutChange(() => this.fitWidths()),
    ];
  }

  /** Adds, moves and removes zones so that the editor has exactly `requests`. */
  sync(requests: ViewZoneRequest[]): void {
    const wanted = new Map(requests.map((request) => [request.key, request]));
    const isUnchanged = requests.length === this.zones.size && requests.every((request) => {
      const spec = this.zones.get(request.key)?.spec;
      return spec?.afterLineNumber === request.afterLineNumber && spec.ordinal === request.ordinal;
    });
    if (isUnchanged) return;

    let nodesChanged = false;
    this.editor.changeViewZones((accessor) => {
      for (const [key, zone] of this.zones) {
        if (wanted.has(key)) continue;
        accessor.removeZone(zone.id);
        this.contentSizes.unobserve(zone.content);
        this.zones.delete(key);
        nodesChanged = true;
      }
      for (const request of requests) {
        const zone = this.zones.get(request.key);
        if (!zone) {
          this.zones.set(request.key, this.addZone(accessor, request));
          nodesChanged = true;
        } else if (zone.spec.ordinal !== request.ordinal) {
          // `layoutZone` reads the line and the height again, not the
          // ordinal, so the zone goes in afresh, with the same elements.
          accessor.removeZone(zone.id);
          zone.spec.afterLineNumber = request.afterLineNumber;
          zone.spec.ordinal = request.ordinal;
          zone.id = accessor.addZone(zone.spec);
        } else if (zone.spec.afterLineNumber !== request.afterLineNumber) {
          zone.spec.afterLineNumber = request.afterLineNumber;
          accessor.layoutZone(zone.id);
        }
      }
    });
    if (!nodesChanged) return;
    this.contentByKey = new Map([...this.zones].map(([key, zone]) => [key, zone.content]));
    this.onChange();
  }

  /** The element each zone's content goes in, by the zone's key. A new map
   *  whenever a zone was added or removed. */
  nodes(): ReadonlyMap<string, HTMLElement> {
    return this.contentByKey;
  }

  dispose(): void {
    for (const listener of this.listeners) listener.dispose();
    this.contentSizes.disconnect();
    // Does nothing once the editor itself is disposed; its zones went with it.
    this.editor.changeViewZones((accessor) => {
      for (const zone of this.zones.values()) accessor.removeZone(zone.id);
    });
    this.zones.clear();
    this.contentByKey = new Map();
  }

  private addZone(accessor: editor.IViewZoneChangeAccessor, request: ViewZoneRequest): Zone {
    const frame = document.createElement("div");
    frame.className = ZONE_FRAME_CLASS;
    frame.addEventListener("contextmenu", keepFromEditor);
    const content = document.createElement("div");
    content.className = ZONE_CLASS;
    content.dataset.zoneKey = request.key;
    content.style.maxWidth = `${this.visibleWidth()}px`;
    frame.appendChild(content);

    const spec: editor.IViewZone = {
      afterLineNumber: request.afterLineNumber,
      ordinal: request.ordinal,
      heightInPx: UNMEASURED_HEIGHT_PX,
      domNode: frame,
      suppressMouseDown: false,
      showInHiddenAreas: true,
    };
    const zone = { id: accessor.addZone(spec), spec, content };
    this.contentSizes.observe(content);
    return zone;
  }

  /** Makes every zone whose content changed height as tall as its content. */
  private fitHeights(): void {
    const resized: Zone[] = [];
    for (const zone of this.zones.values()) {
      // Monaco takes a zone that is off screen out of the page's layout,
      // which leaves its content no height to read. It keeps the last one.
      // A zone whose content has not been put in yet waits for it.
      if (zone.content.offsetParent === null || !zone.content.hasChildNodes()) continue;
      // A whole number of pixels: Monaco drops the fraction.
      const height = Math.ceil(zone.content.getBoundingClientRect().height);
      if (height === zone.spec.heightInPx) continue;
      zone.spec.heightInPx = height;
      resized.push(zone);
    }
    this.layout(resized);
  }

  /**
   * A zone is as wide as the editor's longest line, which without word wrap
   * can be far wider than the editor. Its content stops at the editor's right
   * edge, short of the scrollbar, so that it wraps where it can be read.
   */
  private fitWidths(): void {
    const maxWidth = `${this.visibleWidth()}px`;
    for (const zone of this.zones.values()) zone.content.style.maxWidth = maxWidth;
  }

  private visibleWidth(): number {
    const { contentWidth, verticalScrollbarWidth } = this.editor.getLayoutInfo();
    return Math.max(0, contentWidth - verticalScrollbarWidth);
  }

  private layout(zones: Zone[]): void {
    if (zones.length === 0) return;
    this.editor.changeViewZones((accessor) => {
      for (const zone of zones) accessor.layoutZone(zone.id);
    });
  }
}
