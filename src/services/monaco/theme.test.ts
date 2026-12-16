import { describe, it, expect } from "vitest";
import { buildMonacoTheme } from "./theme";
import type { AppThemeColors } from "./theme";

const colors: AppThemeColors = {
  bgPrimary: "#101112",
  textPrimary: "#e0e1e2",
  textSecondary: "#a0a1a2",
  textTertiary: "#707172",
  diffAdded: "#11aa33",
  diffRemoved: "#cc2244",
  borderDefault: "#303132",
  searchMatch: "#facc15",
  searchMatchActive: "#fb923c",
};

describe("buildMonacoTheme", () => {
  it("keeps Monaco's light token palette in light mode", () => {
    expect(buildMonacoTheme("light", colors)).toMatchObject({ base: "vs", inherit: true });
  });

  it("keeps Monaco's dark token palette in dark mode", () => {
    expect(buildMonacoTheme("dark", colors)).toMatchObject({ base: "vs-dark", inherit: true });
  });

  it("takes the editor and line-number colours from the app theme", () => {
    expect(buildMonacoTheme("dark", colors).colors).toMatchObject({
      "editor.background": "#101112",
      "editor.foreground": "#e0e1e2",
      "editorLineNumber.foreground": "#707172",
      "editorLineNumber.activeForeground": "#a0a1a2",
    });
  });

  it("tints changed lines and the changed text in them at 15% of the app's diff colours each", () => {
    expect(buildMonacoTheme("dark", colors).colors).toMatchObject({
      "diffEditor.insertedLineBackground": "#11aa3326",
      "diffEditor.removedLineBackground": "#cc224426",
      "diffEditor.insertedTextBackground": "#11aa3326",
      "diffEditor.removedTextBackground": "#cc224426",
    });
  });

  it("draws folded unchanged regions on the app background, edged in the app border colour", () => {
    expect(buildMonacoTheme("light", colors).colors).toMatchObject({
      "diffEditor.unchangedRegionBackground": "#101112",
      "diffEditor.unchangedRegionShadow": "#303132",
    });
  });
});
