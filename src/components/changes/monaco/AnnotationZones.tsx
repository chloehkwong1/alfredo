import { createPortal } from "react-dom";
import type { Annotation } from "../../../types";
import { zoneOrdinal } from "../../../services/monaco/zonePlacement";
import type { PlacedGroup } from "../../../services/monaco/zonePlacement";
import { AnnotationBubble } from "../AnnotationBubble";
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
  onDeleteAnnotation: (annotationId: string) => void;
  onEditAnnotation: (annotationId: string, newText: string) => void;
}

/**
 * The saved comments of a file drawn by Monaco, each line's in the zone under
 * that line. Comments on a deleted line that inline view draws inside a block
 * of deleted lines sit directly above the block, named by their old line
 * number, with an arrow down to the block.
 */
export function AnnotationZones({ groups, zoneNodes, onDeleteAnnotation, onEditAnnotation }: AnnotationZonesProps) {
  return groups.map((group) => {
    const node = zoneNodes.get(zoneKey(group));
    if (!node) return null;
    return createPortal(
      <>
        {group.oldLineLabel !== null && (
          <div className="alfredo-monaco-zone-old-line px-3 pt-1 text-[10px] text-text-tertiary select-none">
            old line {group.oldLineLabel} ↓
          </div>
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
