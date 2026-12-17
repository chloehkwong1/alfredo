import { useEffect, useMemo, useRef, useState } from "react";
import { getOversizedDiffContent } from "../api";
import {
  afterFailedFetch,
  canBecomeRenderable,
  FETCH_RETRY_MS,
  resolveDiffContent,
  sideSource,
} from "../services/monaco/decorations";
import type { DiffContent, FetchedSide, SideSource } from "../services/monaco/decorations";
import type { DiffFile } from "../types";

export type { DiffContent };

const NOT_DRAWN: DiffContent = { status: "loading" };
const NEVER_DRAWABLE: DiffContent = { status: "unavailable" };

/**
 * The last text fetched for one side over 1 MB. Fetches once per version, so
 * the list's polling (`useChangesData`) never carries it, and nothing while
 * `source` is null.
 * A result that comes back after a newer one is dropped.
 *
 * A fetch that fails is tried again on a timer of its own, ten seconds later
 * (`afterFailedFetch`): the list refresh hands over the same objects while
 * nothing changes, so it cannot be what asks again. After the last try the
 * version is stored as having no text, marked `failed`, and is left at that.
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

  // The fetches of one version that have failed in a row, and whether the
  // wait before the next try is still on.
  const failures = useRef<{ version: string; count: number; waiting: boolean } | null>(null);
  const retryTimer = useRef(0);
  // Counts the waits that have ended: each runs the effect below again.
  const [retries, setRetries] = useState(0);
  useEffect(() => () => window.clearTimeout(retryTimer.current), []);

  const wanted = source?.kind === "on-demand" ? source : null;
  const version = wanted?.version ?? null;
  const blobOid = wanted?.blobOid ?? null;

  useEffect(() => {
    if (version === null || version === fetchedVersion) return;
    // Not cancelled on cleanup: a fetch that is already running serves the
    // next run of this effect too (Strict Mode, a card collapsed and expanded
    // again) instead of being sent a second time.
    if (inFlight.current?.version === version) return;
    if (failures.current?.version === version && failures.current.waiting) return;
    const request = { version, id: ++lastRequestId.current };
    inFlight.current = request;
    const store = (result: FetchedSide) => {
      if (request.id < storedRequestId.current) return;
      storedRequestId.current = request.id;
      setFetched(result);
    };
    getOversizedDiffContent(repoPath, blobOid, filePath).then(
      (text) => {
        if (inFlight.current === request) inFlight.current = null;
        if (failures.current?.version === version) failures.current = null;
        store({ version, text });
      },
      (error: unknown) => {
        if (inFlight.current === request) inFlight.current = null;
        const count = (failures.current?.version === version ? failures.current.count : 0) + 1;
        if (afterFailedFetch(count) === "give-up") {
          failures.current = null;
          console.warn(`[diff] could not fetch ${filePath}; giving up after ${count} tries`, error);
          store({ version, text: null, failed: true });
          return;
        }
        console.warn(`[diff] could not fetch ${filePath}; trying again in ${FETCH_RETRY_MS / 1000} s`, error);
        const failed = { version, count, waiting: true };
        failures.current = failed;
        window.clearTimeout(retryTimer.current);
        retryTimer.current = window.setTimeout(() => {
          failed.waiting = false;
          setRetries((n) => n + 1);
        }, FETCH_RETRY_MS);
      },
    );
  }, [version, blobOid, fetchedVersion, filePath, repoPath, retries]);

  return fetched;
}

/**
 * Both sides of a file's text for the Monaco renderer. A side the diff list
 * left out for size (over 1 MB) is fetched on its own: once per blob, or for
 * the working-tree file whenever its hunks change. While the working-tree
 * file is fetched again its previous text stays; another blob (another
 * commit) is `loading` until it lands.
 *
 * Nothing is fetched for a file that could not be drawn whatever came back:
 * one with a side that is binary or over 5 MB. It is `unavailable` at once.
 *
 * With `enabled` false (no Monaco editor draws the card) the hook does no
 * work at all, not even reading the hunks, and returns `loading`; what it
 * fetched before is kept for when it is enabled again.
 */
export function useDiffContent(file: DiffFile, repoPath: string, enabled: boolean): DiffContent {
  const original = useMemo(() => (enabled ? sideSource(file, "original") : null), [enabled, file]);
  const modified = useMemo(() => (enabled ? sideSource(file, "modified") : null), [enabled, file]);
  const drawable = original !== null && modified !== null
    && canBecomeRenderable(file.status, { original, modified });
  const fetchedOriginal = useFetchedSide(drawable ? original : null, file.path, repoPath);
  const fetchedModified = useFetchedSide(drawable ? modified : null, file.path, repoPath);
  if (!original || !modified) return NOT_DRAWN;
  if (!drawable) return NEVER_DRAWABLE;
  return resolveDiffContent(
    { original, modified },
    { original: fetchedOriginal, modified: fetchedModified },
  );
}
