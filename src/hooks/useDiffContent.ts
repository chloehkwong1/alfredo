import { useEffect, useMemo, useRef, useState } from "react";
import { getOversizedDiffContent } from "../api";
import { resolveDiffContent, sideSource } from "../services/monaco/decorations";
import type { DiffContent, FetchedSide, SideSource } from "../services/monaco/decorations";
import type { DiffFile } from "../types";

export type { DiffContent };

/**
 * The last text fetched for one side over 1 MB. Fetches once per version,
 * only while `enabled`, so the 3 s list refresh never carries it. A result
 * that comes back after a newer one is dropped.
 */
function useFetchedSide(
  source: SideSource,
  filePath: string,
  repoPath: string,
  enabled: boolean,
): FetchedSide | null {
  const [fetched, setFetched] = useState<FetchedSide | null>(null);
  const inFlight = useRef<{ version: string; id: number } | null>(null);
  const lastRequestId = useRef(0);
  const storedRequestId = useRef(0);

  const version = source.kind === "on-demand" ? source.version : null;
  const blobOid = source.kind === "on-demand" ? source.blobOid : null;
  const fetchedVersion = fetched?.version ?? null;

  useEffect(() => {
    if (!enabled || version === null || version === fetchedVersion) return;
    // Not cancelled on cleanup: a fetch that is already running serves the
    // next run of this effect too (a re-render, Strict Mode, a card collapsed
    // and expanded again) instead of being sent a second time.
    if (inFlight.current?.version === version) return;
    const request = { version, id: ++lastRequestId.current };
    inFlight.current = request;
    getOversizedDiffContent(repoPath, blobOid, filePath)
      .catch((error: unknown) => {
        console.warn(`[diff] could not fetch ${filePath}`, error);
        return null;
      })
      .then((text) => {
        if (inFlight.current === request) inFlight.current = null;
        if (request.id < storedRequestId.current) return;
        storedRequestId.current = request.id;
        setFetched({ version: request.version, text });
      });
  }, [enabled, version, fetchedVersion, blobOid, filePath, repoPath]);

  return fetched;
}

/**
 * Both sides of a file's text for the Monaco renderer. A side the diff list
 * left out for size (over 1 MB) is fetched on its own: once per blob, or for
 * the working-tree file whenever its hunks change. While a side is fetched
 * again its previous text stays. With `enabled` false nothing is fetched and
 * the hook returns what it already has.
 */
export function useDiffContent(file: DiffFile, repoPath: string, enabled: boolean): DiffContent {
  const original = useMemo(() => sideSource(file, "original"), [file]);
  const modified = useMemo(() => sideSource(file, "modified"), [file]);
  const fetchedOriginal = useFetchedSide(original, file.path, repoPath, enabled);
  const fetchedModified = useFetchedSide(modified, file.path, repoPath, enabled);
  return resolveDiffContent(
    { original, modified },
    { original: fetchedOriginal, modified: fetchedModified },
  );
}
