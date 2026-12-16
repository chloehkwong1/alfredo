/**
 * Heads a zone whose content is on a deleted line that inline view draws
 * inside a block of deleted lines: the zone sits directly above the block, so
 * the label names the line by its old number, with an arrow down to the block.
 */
export function OldLineLabel({ line }: { line: number }) {
  return (
    <div className="alfredo-monaco-zone-old-line px-3 pt-1 text-[10px] text-text-tertiary select-none">
      old line {line} ↓
    </div>
  );
}
