import { afterEach, describe, expect, it, vi } from "vitest";
import {
  MONACO_DIFF_DEFAULTS,
  isMonacoDiffEnabled,
  monacoDiffOverride,
  setMonacoDiffOverride,
} from "./renderer";

afterEach(() => {
  vi.restoreAllMocks();
  window.localStorage.clear();
});

describe("isMonacoDiffEnabled", () => {
  it("is on for both layouts when the override is 1", () => {
    window.localStorage.setItem("alfredo:monaco", "1");
    expect(isMonacoDiffEnabled("fill")).toBe(true);
    expect(isMonacoDiffEnabled("stacked")).toBe(true);
  });

  it("is off for both layouts when the override is 0", () => {
    window.localStorage.setItem("alfredo:monaco", "0");
    expect(isMonacoDiffEnabled("fill")).toBe(false);
    expect(isMonacoDiffEnabled("stacked")).toBe(false);
  });

  it("falls back to the defaults when unset", () => {
    expect(isMonacoDiffEnabled("fill")).toBe(MONACO_DIFF_DEFAULTS.fill);
    expect(isMonacoDiffEnabled("stacked")).toBe(MONACO_DIFF_DEFAULTS.stacked);
  });
});

describe("setMonacoDiffOverride", () => {
  it("stores 1 for on and fires the change event once", () => {
    const listener = vi.fn();
    window.addEventListener("alfredo-diff-renderer-changed", listener);
    setMonacoDiffOverride("on");
    window.removeEventListener("alfredo-diff-renderer-changed", listener);
    expect(window.localStorage.getItem("alfredo:monaco")).toBe("1");
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it("removes the key for null", () => {
    window.localStorage.setItem("alfredo:monaco", "1");
    setMonacoDiffOverride(null);
    expect(window.localStorage.getItem("alfredo:monaco")).toBeNull();
  });
});

describe("monacoDiffOverride", () => {
  it("reads as null when localStorage throws", () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("denied");
    });
    expect(monacoDiffOverride()).toBeNull();
  });
});
