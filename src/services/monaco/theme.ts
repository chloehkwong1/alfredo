import type { editor } from "monaco-editor";
import { readCurrentThemeMode } from "../../lib/themeMeta";

/** The app theme's colours Monaco is painted with, each as "#rrggbb". */
export interface AppThemeColors {
  bgPrimary: string;
  textPrimary: string;
  textSecondary: string;
  textTertiary: string;
  diffAdded: string;
  diffRemoved: string;
  borderDefault: string;
  searchMatch: string;
  searchMatchActive: string;
}

const THEME_NAME = "alfredo";

// Alpha suffix for "#rrggbb": 15%, the legacy renderer's tint for a changed
// line. Changed text gets the same again, not more: Monaco paints a wholly
// added or deleted block with the line colour and the text colour on top of
// each other, so a stronger text colour makes those blocks far heavier than
// the legacy renderer's.
const CHANGE_TINT_ALPHA = "26";

/** Token colours stay on Monaco's own `vs` / `vs-dark` palettes; everything
 *  around the code comes from the app theme. */
export function buildMonacoTheme(
  mode: "light" | "dark",
  c: AppThemeColors,
): editor.IStandaloneThemeData {
  return {
    base: mode === "light" ? "vs" : "vs-dark",
    inherit: true,
    rules: [],
    colors: {
      "editor.background": c.bgPrimary,
      "editor.foreground": c.textPrimary,
      "editorLineNumber.foreground": c.textTertiary,
      "editorLineNumber.activeForeground": c.textSecondary,
      "diffEditor.insertedLineBackground": c.diffAdded + CHANGE_TINT_ALPHA,
      "diffEditor.removedLineBackground": c.diffRemoved + CHANGE_TINT_ALPHA,
      "diffEditor.insertedTextBackground": c.diffAdded + CHANGE_TINT_ALPHA,
      "diffEditor.removedTextBackground": c.diffRemoved + CHANGE_TINT_ALPHA,
      "diffEditor.unchangedRegionBackground": c.bgPrimary,
      "diffEditor.unchangedRegionShadow": c.borderDefault,
    },
  };
}

/**
 * The live app theme, read from the CSS variables on `<html>`.
 *
 * A theme may write a colour in any CSS syntax (`#hex`, `rgb()`, `oklch()`,
 * `color-mix()` …), so the browser does the conversion: a probe element
 * resolves the variable to one computed colour, and a 1×1 canvas painted with
 * it gives that colour back as sRGB bytes. Alpha is dropped; for a translucent
 * variable (`--search-match*`) the canvas's premultiplied storage can leave
 * each channel a step or two off.
 */
export function readAppThemeColors(): AppThemeColors {
  const probe = document.createElement("span");
  probe.style.display = "none";
  document.body.appendChild(probe);
  const canvas = document.createElement("canvas");
  canvas.width = 1;
  canvas.height = 1;
  const pixel = canvas.getContext("2d", { willReadFrequently: true })!;

  const hex = (cssVariable: string): string => {
    probe.style.color = `var(${cssVariable})`;
    pixel.clearRect(0, 0, 1, 1);
    pixel.fillStyle = getComputedStyle(probe).color;
    pixel.fillRect(0, 0, 1, 1);
    const [r, g, b] = pixel.getImageData(0, 0, 1, 1).data;
    return "#" + [r, g, b].map((channel) => channel.toString(16).padStart(2, "0")).join("");
  };

  const colors: AppThemeColors = {
    bgPrimary: hex("--bg-primary"),
    textPrimary: hex("--text-primary"),
    textSecondary: hex("--text-secondary"),
    textTertiary: hex("--text-tertiary"),
    diffAdded: hex("--diff-added"),
    diffRemoved: hex("--diff-removed"),
    borderDefault: hex("--border-default"),
    searchMatch: hex("--search-match"),
    searchMatchActive: hex("--search-match-active"),
  };
  probe.remove();
  return colors;
}

let monacoEditor: typeof editor | null = null;

/** Paint Monaco in the app theme as it is right now. A no-op until Monaco is
 *  loaded; `loadMonaco` applies the theme when that happens. */
export function applyMonacoTheme(): void {
  if (!monacoEditor) return;
  monacoEditor.defineTheme(THEME_NAME, buildMonacoTheme(readCurrentThemeMode(), readAppThemeColors()));
  monacoEditor.setTheme(THEME_NAME);
}

/** Called once by `loadMonaco`: paints the freshly loaded Monaco in the app
 *  theme and repaints it whenever the app theme changes. */
export function keepMonacoOnAppTheme(loadedEditor: typeof editor): void {
  monacoEditor = loadedEditor;
  applyMonacoTheme();
  window.addEventListener("alfredo-theme-changed", applyMonacoTheme);
}
