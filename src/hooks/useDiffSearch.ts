import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { DiffFile } from "../types";
import { useLayoutStore } from "../stores/layoutStore";
import { isTypingTarget } from "../lib/typingTarget";

export interface SearchMatch {
  filePath: string;
  hunkIndex: number;
  lineIndex: number;
}

/** The match the reader is on. */
export interface ActiveSearchMatch extends SearchMatch {
  /** Counts the times the reader has asked to be taken to a match (Enter,
   *  Shift+Enter, the toolbar's arrows). Each is a request to bring the
   *  active match into view, also when that is the match it already was. */
  revealRequest: number;
}

/** The active match as the card of its file gets it. */
export type ActiveSearchMatchInFile = Omit<ActiveSearchMatch, "filePath">;

const EMPTY_MATCHES: SearchMatch[] = [];

export function useDiffSearch(
  displayFiles: DiffFile[],
  setCollapsedFiles: React.Dispatch<React.SetStateAction<Set<string>>>,
  setActiveFilePath: (path: string | null) => void,
  worktreeId: string,
  paneId: string,
) {
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [currentMatchIndex, setCurrentMatchIndex] = useState(0);
  const [revealRequest, setRevealRequest] = useState(0);
  const searchInputRef = useRef<HTMLInputElement>(null);

  // Debounce the search query so match computation doesn't block every keystroke.
  // The raw searchQuery is still passed to components for immediate visual highlights.
  const [debouncedQuery, setDebouncedQuery] = useState("");
  useEffect(() => {
    if (!searchQuery) {
      setDebouncedQuery("");
      return;
    }
    const id = setTimeout(() => setDebouncedQuery(searchQuery), 150);
    return () => clearTimeout(id);
  }, [searchQuery]);

  const matches = useMemo(() => {
    if (!debouncedQuery) return EMPTY_MATCHES;
    const result: SearchMatch[] = [];
    const lq = debouncedQuery.toLowerCase();
    for (const file of displayFiles) {
      for (let hi = 0; hi < file.hunks.length; hi++) {
        for (let li = 0; li < file.hunks[hi].lines.length; li++) {
          if (file.hunks[hi].lines[li].content.toLowerCase().includes(lq)) {
            result.push({ filePath: file.path, hunkIndex: hi, lineIndex: li });
          }
        }
      }
    }
    return result;
  }, [displayFiles, debouncedQuery]);

  // Reset match index when query changes. In the render that brings the new
  // query, not in an effect after it: for that one render the active match
  // would be the new query's match at the old query's index, and the view
  // would scroll to it.
  const [indexedQuery, setIndexedQuery] = useState(debouncedQuery);
  if (indexedQuery !== debouncedQuery) {
    setIndexedQuery(debouncedQuery);
    setCurrentMatchIndex(0);
  }

  const navigateMatch = useCallback(
    (direction: "next" | "prev") => {
      if (matches.length === 0) return;
      const newIndex =
        direction === "next"
          ? (currentMatchIndex + 1) % matches.length
          : (currentMatchIndex - 1 + matches.length) % matches.length;
      setCurrentMatchIndex(newIndex);
      setRevealRequest((count) => count + 1);

      const match = matches[newIndex];
      // Expand the file if collapsed
      setCollapsedFiles((prev) => {
        if (!prev.has(match.filePath)) return prev;
        const next = new Set(prev);
        next.delete(match.filePath);
        return next;
      });
      setActiveFilePath(match.filePath);

      // Scroll to the active match after render
      requestAnimationFrame(() => {
        const el = document.getElementById("active-search-match");
        el?.scrollIntoView({ behavior: "smooth", block: "center" });
      });
    },
    [matches, currentMatchIndex, setCollapsedFiles, setActiveFilePath],
  );

  // Keyboard: "/" to open search, Cmd/Ctrl+F to open search, Escape to close,
  // Enter/Shift+Enter to navigate. Listens on window and gates by activePaneId
  // so Cmd+F works regardless of where focus lives in the DOM (diff content
  // isn't focusable, so focus often sits on <body>) — but a non-active pane
  // in a split layout won't claim the event.
  useEffect(() => {
    function handleSearchKeys(e: KeyboardEvent) {
      const isCmdF = (e.metaKey || e.ctrlKey) && e.key === "f";
      const isSlash = e.key === "/";
      const isEscape = e.key === "Escape";
      const isEnter = e.key === "Enter";

      // Only the active pane in this worktree should claim Cmd+F / "/".
      const activePaneId = useLayoutStore.getState().activePaneId[worktreeId];
      const isActivePane = activePaneId === paneId;

      if ((isCmdF && isActivePane) || (isSlash && !isTypingTarget(e.target) && isActivePane)) {
        e.preventDefault();
        e.stopPropagation();
        setSearchOpen(true);
        requestAnimationFrame(() => searchInputRef.current?.focus());
        return;
      }

      // Escape closes search when it's open (for the active pane).
      if (isEscape && searchOpen && isActivePane) {
        setSearchOpen(false);
        setSearchQuery("");
        return;
      }

      // Enter / Shift+Enter to navigate matches (when search input is focused)
      if (isEnter && document.activeElement === searchInputRef.current) {
        e.preventDefault();
        navigateMatch(e.shiftKey ? "prev" : "next");
      }
    }

    window.addEventListener("keydown", handleSearchKeys);
    return () => {
      window.removeEventListener("keydown", handleSearchKeys);
    };
  }, [searchOpen, navigateMatch, worktreeId, paneId]);

  // Compute active search match for highlighting
  const activeSearchMatch = useMemo((): ActiveSearchMatch | null => {
    const match = matches[currentMatchIndex];
    return match ? { ...match, revealRequest } : null;
  }, [matches, currentMatchIndex, revealRequest]);

  return {
    searchOpen,
    setSearchOpen,
    searchQuery,
    setSearchQuery,
    searchInputRef,
    matches,
    currentMatchIndex,
    navigateMatch,
    activeSearchMatch,
  };
}
