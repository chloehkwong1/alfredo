import { createPortal } from "react-dom";
import type { Annotation } from "../../../types";
import { zoneOrdinal } from "../../../services/monaco/zonePlacement";
import type { PlacedGroup } from "../../../services/monaco/zonePlacement";
import { AnnotationBubble } from "../AnnotationBubble";
import { OldLineLabel } from "./OldLineLabel";
import type { LineZone } from "./useLineZones";

// A line can have zones of more than one kind; the prefix keeps their keys apart.
const zoneKey = (group: PlacedGroup<Annotation>) => `annotation:${group.key}`;

/** The zone that holds one line's comments. */
export function annotationZone(group: PlacedGroup<Annotation>): LineZone {
  return {
    key: zoneKey(group),
    editor: group.editor,
    afterLineNumber: group.afterLineNumber,
    ordinal: zoneOrdinal(group),
  };
}

interface AnnotationZonesProps {
  /** The file's comments, by the line each group is drawn under. */
  groups: PlacedGroup<Annotation>[];
  /** Each zone's element, by the zone's key (`useLineZones`). */
  zoneNodes: ReadonlyMap<string, HTMLElement>;
  /** The lines (`${side}:${line}`) that have PR threads. Their zone is the
   *  one directly above the line's comments, and it names an old line. */
  linesWithThreads: ReadonlySet<string>;
  onDeleteAnnotation: (annotationId: string) => void;
  onEditAnnotation: (annotationId: string, newText: string) => void;
}

/**
 * The saved comments of a file drawn by Monaco, each line's in the zone under
 * that line. Comments on a deleted line that inline view draws inside a block
 * of deleted lines sit directly above the block, named by their old line
 * number, with an arrow down to the block. The line is named once: where it
 * has PR threads too, their zone, which comes first, has the name.
 */
export function AnnotationZones({
  groups,
  zoneNodes,
  linesWithThreads,
  onDeleteAnnotation,
  onEditAnnotation,
}: AnnotationZonesProps) {
  return groups.map((group) => {
    const node = zoneNodes.get(zoneKey(group));
    if (!node) return null;
    return createPortal(
      <>
        {group.oldLineLabel !== null && !linesWithThreads.has(group.key) && (
          <OldLineLabel line={group.oldLineLabel} />
        )}
        {group.items.map((annotation) => (
          <AnnotationBubble
            key={annotation.id}
            annotation={annotation}
            onDelete={onDeleteAnnotation}
            onEdit={onEditAnnotation}
          />
        ))}
      </>,
      node,
      group.key,
    );
  });
}
