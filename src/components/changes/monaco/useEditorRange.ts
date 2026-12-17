import { useEffect, useRef, useState } from "react";
import { canReleaseEditors } from "../../../services/monaco/decorations";
import type { ZoneField } from "../../../services/monaco/decorations";
import { PAGE_OF_CARDS } from "../../../services/monaco/renderer";
import { ZONE_CLASS } from "../../../services/monaco/viewZones";
import type { ActiveSearchMatchInFile } from "../../../hooks/useDiffSearch";
import { searchMatchKey } from "./useSearchHighlights";

export interface EditorRangeOptions {
  /** One card of several, drawn by Monaco: it has editors only while it is
   *  near what the page shows, so a page of many files holds a few editors.
   *  Any other card draws its diff from when it first comes near the view. */
  boundsEditors: boolean;
  expanded: boolean;
  /** The card is open and set to show its diff: it draws one once it is near
   *  enough. */
  wantsDiff: boolean;
  /** The box for a new comment on one of the file's lines is open. */
  writingComment: boolean;
  /** How many comments there are, the reader's own and the PR's: when either
   *  changes, what is typed under the card's lines may have been sent. */
  annotationCount: number;
  prCommentCount: number;
  /** The search bar's active match when it is in this card's file. */
  activeSearchMatch: ActiveSearchMatchInFile | null | undefined;
}

export interface EditorRange {
  /** The card has been in or near the view at some time. */
  hasBeenVisible: boolean;
  /** The card draws its diff now. A card that bounds its editors and does
   *  not, but wants to, keeps the place of its diff instead. */
  showsDiff: boolean;
  /** Holds the active match that has been brought into view, for
   *  `useSearchHighlights`. */
  answeredSearchMatch: React.MutableRefObject<string | null>;
}

// A card of a page of cards has Monaco editors while it is no further than
// this from what the page shows.
const EDITOR_RANGE = "1500px";

// What a reader might type in: a text field of either kind, or an element
// made editable.
const FIELD = 'textarea, input, [contenteditable]:not([contenteditable="false"])';

function zoneField(element: HTMLElement): ZoneField {
  if (element instanceof HTMLTextAreaElement) return { kind: "textarea", inputType: "", text: element.value };
  if (element instanceof HTMLInputElement) return { kind: "input", inputType: element.type, text: element.value };
  return { kind: "editable", inputType: "", text: element.textContent ?? "" };
}

/**
 * Whether a reader has something going in a card that its Monaco editors
 * going away would end (`canReleaseEditors`). What is drawn under a line of
 * an editor is inside the card, so the focus there counts as the card's.
 */
export function editorsInUse(card: HTMLElement, writingComment: boolean): boolean {
  const zoneFields: ZoneField[] = [];
  for (const zone of card.querySelectorAll<HTMLElement>(`.${ZONE_CLASS}`)) {
    for (const field of zone.querySelectorAll<HTMLElement>(FIELD)) zoneFields.push(zoneField(field));
  }
  return !canReleaseEditors({
    focusInCard: card.contains(document.activeElement),
    zoneFields,
    writingComment,
  });
}

/**
 * When a file's card draws its diff.
 *
 * A card that does not bound its editors (the legacy renderer, and the one
 * card of the fill layout) draws it from when the card first comes near the
 * view, and from then on.
 *
 * A card that bounds its editors draws it only while the card is open and
 * within `EDITOR_RANGE` of what the page shows, and past that for as long as
 * a reader has something going in its editors (`editorsInUse`). It also
 * brings itself into range when the search bar's active match becomes one of
 * its own.
 *
 * A card that goes from one kind to the other keeps the diff it draws: the
 * same editors, in another layout (`MonacoDiffBody`).
 */
export function useEditorRange(
  cardRef: React.RefObject<HTMLDivElement | null>,
  options: EditorRangeOptions,
): EditorRange {
  const {
    boundsEditors,
    expanded,
    wantsDiff,
    writingComment,
    annotationCount,
    prCommentCount,
    activeSearchMatch,
  } = options;

  // Track whether this card has ever been in/near the viewport.
  // Off-screen cards skip rendering their diff body even when expanded,
  // so "Expand all" does not mount every card at once.
  const [hasBeenVisible, setHasBeenVisible] = useState(false);

  useEffect(() => {
    const node = cardRef.current;
    // A card that bounds its editors has the observer below instead.
    if (!node || hasBeenVisible || boundsEditors) return;

    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting) {
          setHasBeenVisible(true);
          observer.disconnect();
        }
      },
      { rootMargin: "500px" }
    );

    observer.observe(node);
    return () => observer.disconnect();
  }, [cardRef, hasBeenVisible, boundsEditors]);

  const [editorsInRange, setEditorsInRange] = useState(false);
  const [editorsKeptInUse, setEditorsKeptInUse] = useState(false);
  // The only card in the view becomes one of several again (the reader leaves
  // the focused file): it starts to bound its editors while it has some. They
  // stay, as if in range, until the page says whether the card is (the
  // observer below, on the next frame). Dropped for that moment, they would
  // take what a reader is typing under one of their lines with them.
  const [boundedEditors, setBoundedEditors] = useState(boundsEditors);
  if (boundedEditors !== boundsEditors) {
    setBoundedEditors(boundsEditors);
    if (boundsEditors && wantsDiff && hasBeenVisible) setEditorsInRange(true);
  }
  const drawsEditors = editorsInRange || editorsKeptInUse;
  // Read when the card goes out of range, which no render announces.
  const latest = useRef({ drawsEditors, writingComment });
  useEffect(() => {
    latest.current = { drawsEditors, writingComment };
  });

  // Watched only while the card is open, and afresh each time it opens: a
  // closed card is as tall as its header, so a page of closed cards has
  // most of them in range, and "Expand all" would mount editors in every
  // one. Opened, a card first keeps the place of its diff, and what is in
  // range is worked out with every card at about its full height.
  useEffect(() => {
    const card = cardRef.current;
    if (!card || !boundsEditors || !expanded) return;

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[entries.length - 1].isIntersecting) {
          setHasBeenVisible(true);
          setEditorsInRange(true);
          setEditorsKeptInUse(false);
        } else {
          setEditorsInRange(false);
          setEditorsKeptInUse(latest.current.drawsEditors && editorsInUse(card, latest.current.writingComment));
        }
      },
      // Measured from what scrolls the cards. From the window, a margin
      // counts for nothing: the scrolling element clips the card first.
      { root: card.closest(PAGE_OF_CARDS), rootMargin: EDITOR_RANGE }
    );

    observer.observe(card);
    return () => {
      observer.disconnect();
      setEditorsInRange(false);
      setEditorsKeptInUse(false);
    };
  }, [cardRef, boundsEditors, expanded]);

  // Editors kept out of range go once nothing is going on in them. Out of
  // range a reader can end that only from elsewhere: the focus moves to
  // another card or the search bar, the comment box closes, a comment or a
  // reply sent on the way out lands.
  useEffect(() => {
    const card = cardRef.current;
    if (!card || !editorsKeptInUse) return;
    const releaseWhenIdle = () => {
      if (!editorsInUse(card, writingComment)) setEditorsKeptInUse(false);
    };
    // Where the focus went is known only once it is there.
    let afterFocusMoved = 0;
    const onFocusOut = () => {
      window.clearTimeout(afterFocusMoved);
      afterFocusMoved = window.setTimeout(releaseWhenIdle);
    };
    card.addEventListener("focusout", onFocusOut);
    releaseWhenIdle();
    return () => {
      window.clearTimeout(afterFocusMoved);
      card.removeEventListener("focusout", onFocusOut);
    };
  }, [cardRef, editorsKeptInUse, writingComment, annotationCount, prCommentCount]);

  const showsDiff = wantsDiff && (boundsEditors ? drawsEditors : hasBeenVisible);

  // The Monaco renderer brings the search bar's active match into view once
  // for each request to (`useSearchHighlights`): when it becomes another
  // match, and each time the reader presses Enter in the search bar, which
  // also opens the match's card. Which request that was is kept here, not
  // with the editors: a card collapsed and opened again mounts new ones, and
  // they must not scroll the page a second time.
  //
  // A card that does not bound its editors: a match that becomes active
  // while the card has never been near the view counts as answered too. Its
  // editors mount when the reader scrolls to the card, and scrolling to the
  // match then would take the page from under them.
  //
  // A card that bounds its editors settles a request when it is made, so
  // that the page moves on a search and never later, on a click on a card's
  // header or a scroll. If the card has editors, they show the match.
  // If it would have them in range, it scrolls itself to the top of what the
  // page shows, which brings it into range, and the editors that mount then
  // show the match. `searchMatchInHand` is the match editors have been left
  // to show: should they go before they have (the reader scrolled on), it
  // counts as answered. In any other card (closed, as when the match came
  // from typing, or showing its file rendered) the request is answered at
  // once, and so is one that stood when the card was mounted.
  const answeredSearchMatch = useRef<string | null>(null);
  const activeSearchKey = activeSearchMatch ? searchMatchKey(activeSearchMatch) : null;
  const searchMatchInHand = useRef(activeSearchKey);
  useEffect(() => {
    if (activeSearchKey === null) {
      answeredSearchMatch.current = null;
      searchMatchInHand.current = null;
      return;
    }
    if (!boundsEditors) {
      if (!hasBeenVisible) answeredSearchMatch.current = activeSearchKey;
      return;
    }
    if (answeredSearchMatch.current === activeSearchKey) return;
    if (showsDiff) {
      searchMatchInHand.current = activeSearchKey;
      return;
    }
    const card = cardRef.current;
    const page = card?.closest<HTMLElement>(PAGE_OF_CARDS);
    if (searchMatchInHand.current !== activeSearchKey && wantsDiff && card && page) {
      searchMatchInHand.current = activeSearchKey;
      page.scrollTop += card.getBoundingClientRect().top - (page.getBoundingClientRect().top + page.clientTop);
    } else {
      answeredSearchMatch.current = activeSearchKey;
    }
  }, [cardRef, activeSearchKey, showsDiff, boundsEditors, wantsDiff, hasBeenVisible]);

  return { hasBeenVisible, showsDiff, answeredSearchMatch };
}
