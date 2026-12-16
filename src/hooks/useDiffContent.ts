import { useEffect, useMemo, useRef, useState } from "react";
import { getOversizedDiffContent } from "../api";
import { resolveDiffContent, sideSource } from "../services/monaco/decorations";
import type { DiffContent, FetchedSide, SideSource } from "../services/monaco/decorations";
import type { DiffFile } from "../types";

export type { DiffContent };

const NOT_DRAWN: DiffContent = { status: "loading" };

/**
 * The last text fetched for one side over 1 MB. Fetches once per version, so
 * the 3 s list refresh never carries it, and nothing while `source` is null.
 * A result that comes back after a newer one is dropped. A fetch that fails
 * is not a result: the side stays as it was, and the next poll asks again.
 */
function useFetchedSide(
  source: SideSource | null,
  filePath: string,
  repoPath: string,
): FetchedSide | null {
  const [fetched, setFetched] = useState<FetchedSide | null>(null);
  const inFlight = useRef<{ version: string; id: number } | null>(null);
  const lastRequestId = useRef(0);
  const storedRequestId = useRef(0);
  const fetchedVersion = fetched?.version ?? null;

  // `source` is a new object on every poll, so this runs once per poll; that
  // is when a failed fetch is tried again, never in the same pass.
  useEffect(() => {
    if (source?.kind !== "on-demand" || source.version === fetchedVersion) return;
    // Not cancelled on cleanup: a fetch that is already running serves the
    // next run of this effect too (a poll, Strict Mode, a card collapsed and
    // expanded again) instead of being sent a second time.
    if (inFlight.current?.version === source.version) return;
    const request = { version: source.version, id: ++lastRequestId.current };
    inFlight.current = request;
    getOversizedDiffContent(repoPath, source.blobOid, filePath).then(
      (text) => {
        if (inFlight.current === request) inFlight.current = null;
        if (request.id < storedRequestId.current) return;
        storedRequestId.current = request.id;
        setFetched({ version: request.version, text });
      },
      (error: unknown) => {
        if (inFlight.current === request) inFlight.current = null;
        console.warn(`[diff] could not fetch ${filePath}; trying again on the next refresh`, error);
      },
    );
  }, [source, fetchedVersion, filePath, repoPath]);

  return fetched;
}

/**
 * Both sides of a file's text for the Monaco renderer. A side the diff list
 * left out for size (over 1 MB) is fetched on its own: once per blob, or for
 * the working-tree file whenever its hunks change. While a side is fetched
 * again its previous text stays.
 *
 * With `enabled` false (no Monaco editor draws the card) the hook does no
 * work at all, not even reading the hunks, and returns `loading`; what it
 * fetched before is kept for when it is enabled again.
 */
export function useDiffContent(file: DiffFile, repoPath: string, enabled: boolean): DiffContent {
  const original = useMemo(() => (enabled ? sideSource(file, "original") : null), [enabled, file]);
  const modified = useMemo(() => (enabled ? sideSource(file, "modified") : null), [enabled, file]);
  const fetchedOriginal = useFetchedSide(original, file.path, repoPath);
  const fetchedModified = useFetchedSide(modified, file.path, repoPath);
  if (!original || !modified) return NOT_DRAWN;
  return resolveDiffContent(
    { original, modified },
    { original: fetchedOriginal, modified: fetchedModified },
  );
}
