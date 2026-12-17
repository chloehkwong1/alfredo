import { useSyncExternalStore } from "react";

export type DiffLayout = "fill" | "stacked";
export type MonacoDiffOverride = "on" | "off" | null;

/** Which layouts use the Monaco diff renderer when no override is set. */
export const MONACO_DIFF_DEFAULTS: Record<DiffLayout, boolean> = {
  fill: false,
  stacked: false,
};

/**
 * Marks the element that scrolls a page of cards up and down (the stacked
 * layout, and every view of the legacy renderer). `ChangesView` sets it; the
 * Monaco renderer finds the page by it.
 */
export const PAGE_OF_CARDS_ATTRIBUTE = "data-changes-scroller";
/** Selects the element that scrolls a page of cards. */
export const PAGE_OF_CARDS = `[${PAGE_OF_CARDS_ATTRIBUTE}]`;

const STORAGE_KEY = "alfredo:monaco";
const CHANGE_EVENT = "alfredo-diff-renderer-changed";

export function monacoDiffOverride(): MonacoDiffOverride {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (raw === "1") return "on";
    if (raw === "0") return "off";
  } catch {
    // storage unavailable: no override
  }
  return null;
}

export function setMonacoDiffOverride(v: MonacoDiffOverride): void {
  try {
    if (v === null) window.localStorage.removeItem(STORAGE_KEY);
    else window.localStorage.setItem(STORAGE_KEY, v === "on" ? "1" : "0");
  } catch {
    // storage unavailable: nothing to persist
  }
  window.dispatchEvent(new Event(CHANGE_EVENT));
}

export function isMonacoDiffEnabled(layout: DiffLayout): boolean {
  const override = monacoDiffOverride();
  if (override === null) return MONACO_DIFF_DEFAULTS[layout];
  return override === "on";
}

function subscribe(onChange: () => void): () => void {
  window.addEventListener(CHANGE_EVENT, onChange);
  window.addEventListener("storage", onChange);
  return () => {
    window.removeEventListener(CHANGE_EVENT, onChange);
    window.removeEventListener("storage", onChange);
  };
}

export function useMonacoDiffOverride(): MonacoDiffOverride {
  return useSyncExternalStore(subscribe, monacoDiffOverride);
}

export function useMonacoDiffEnabled(layout: DiffLayout): boolean {
  return useSyncExternalStore(subscribe, () => isMonacoDiffEnabled(layout));
}
