import { describe, it, expect } from "vitest";
import { changedLinesEdit, isRenderable, surfaceKindFor } from "./decorations";
import type { LineEdit } from "./decorations";
import { pathToLanguageId } from "./languages";

describe("isRenderable", () => {
  it("refuses a modified file with one side missing", () => {
    expect(isRenderable("modified", "a\n", null)).toBe(false);
    expect(isRenderable("modified", null, "a\n")).toBe(false);
  });

  it("refuses a renamed file with one side missing", () => {
    expect(isRenderable("renamed", "a\n", null)).toBe(false);
  });

  it("refuses a file with no text on either side (binary or oversized)", () => {
    expect(isRenderable("modified", null, null)).toBe(false);
    expect(isRenderable("added", null, null)).toBe(false);
    expect(isRenderable("deleted", null, null)).toBe(false);
  });

  it("accepts a modified file with both sides", () => {
    expect(isRenderable("modified", "a\n", "b\n")).toBe(true);
  });

  it("accepts a renamed file with both sides", () => {
    expect(isRenderable("renamed", "a\n", "a\n")).toBe(true);
  });

  it("accepts an added file with only its new text", () => {
    expect(isRenderable("added", null, "hello\n")).toBe(true);
  });

  it("accepts a deleted file with only its old text", () => {
    expect(isRenderable("deleted", "bye\n", null)).toBe(true);
  });

  it("accepts an added file that is empty", () => {
    expect(isRenderable("added", null, "")).toBe(true);
  });

  it("accepts a modified file emptied on one side", () => {
    expect(isRenderable("modified", "a\n", "")).toBe(true);
  });
});

describe("surfaceKindFor", () => {
  it.each([
    ["added", "modified-only"],
    ["deleted", "original-only"],
    ["modified", "diff"],
    ["renamed", "diff"],
  ] as const)("draws a %s file as %s", (status, kind) => {
    expect(surfaceKindFor(status)).toBe(kind);
  });
});

describe("changedLinesEdit", () => {
  // What a Monaco model does with the edit: the range's text is replaced, and
  // the lines are whatever the result splits into.
  const applied = (shownLines: string[], edit: LineEdit): string[] => {
    const { startLineNumber, startColumn, endLineNumber, endColumn } = edit.range;
    const before = [
      ...shownLines.slice(0, startLineNumber - 1),
      shownLines[startLineNumber - 1].slice(0, startColumn - 1),
    ].join("\n");
    const after = [
      shownLines[endLineNumber - 1].slice(endColumn - 1),
      ...shownLines.slice(endLineNumber),
    ].join("\n");
    return (before + edit.text + after).split("\n");
  };

  const shown = ["one", "two", "three", "four", "five"];

  it("is nothing when the text is the same", () => {
    expect(changedLinesEdit(shown, "one\ntwo\nthree\nfour\nfive")).toBeNull();
    expect(changedLinesEdit([""], "")).toBeNull();
  });

  it("replaces only the line that changed", () => {
    expect(changedLinesEdit(shown, "one\ntwo\nTHREE\nfour\nfive")).toEqual({
      range: { startLineNumber: 3, startColumn: 1, endLineNumber: 3, endColumn: 6 },
      text: "THREE",
    });
  });

  it.each([
    ["a changed run of lines", "one\n2\n3\n3b\nfour\nfive"],
    ["lines added at the top", "zero\none\ntwo\nthree\nfour\nfive"],
    ["lines added in the middle", "one\ntwo\nnew\nnewer\nthree\nfour\nfive"],
    ["lines added at the end", "one\ntwo\nthree\nfour\nfive\nsix\nseven"],
    ["a trailing newline added", "one\ntwo\nthree\nfour\nfive\n"],
    ["lines removed at the top", "three\nfour\nfive"],
    ["lines removed in the middle", "one\nfive"],
    ["lines removed at the end", "one\ntwo"],
    ["a repeated line removed", "one\ntwo\nthree\nfive"],
    ["every line changed", "a\nb"],
    ["all text removed", ""],
  ])("reaches the new text for %s", (_case, text) => {
    const edit = changedLinesEdit(shown, text);
    expect(applied(shown, edit!)).toEqual(text.split("\n"));
  });

  it("reaches the new text from an empty file", () => {
    const edit = changedLinesEdit([""], "one\ntwo\n");
    expect(applied([""], edit!)).toEqual(["one", "two", ""]);
  });

  it("leaves the lines around a change alone", () => {
    const edit = changedLinesEdit(shown, "one\ntwo\nnew\nthree\nfour\nfive");
    expect(edit).toEqual({
      range: { startLineNumber: 3, startColumn: 1, endLineNumber: 3, endColumn: 1 },
      text: "new\n",
    });
  });

  it("reads line ends the way a Monaco model does", () => {
    // A model's lines carry no line ends, whichever kind the file uses.
    expect(changedLinesEdit(shown, "one\r\ntwo\r\nthree\r\nfour\r\nfive")).toBeNull();
    expect(changedLinesEdit(shown, "one\rtwo\nthree\r\nfour\nfive")).toBeNull();
  });

  it("ignores a byte order mark, which a Monaco model never holds", () => {
    expect(changedLinesEdit(shown, "\uFEFFone\ntwo\nthree\nfour\nfive")).toBeNull();
  });
});

describe("pathToLanguageId", () => {
  // One path per extension the legacy renderer highlights
  // (`getLangFromPath` in services/syntaxHighlighter.ts), with the Monaco
  // language that must colour it.
  it.each([
    ["src/app.ts", "typescript"],
    ["src/App.tsx", "typescript"],
    ["src/app.js", "javascript"],
    ["src/App.jsx", "javascript"],
    ["src-tauri/src/lib.rs", "rust"],
    ["package.json", "json"],
    ["src/styles/theme.css", "css"],
    ["index.html", "html"],
    ["README.md", "markdown"],
    ["config/locales/en.yaml", "yaml"],
    ["config/locales/en.yml", "yaml"],
    ["scripts/setup.sh", "shell"],
    ["scripts/setup.bash", "shell"],
    ["scripts/setup.zsh", "shell"],
    ["tools/report.py", "python"],
    ["cmd/main.go", "go"],
    ["db/structure.sql", "sql"],
    ["app/models/shift.rb", "ruby"],
    ["lib/tasks/import.rake", "ruby"],
    ["florence.gemspec", "ruby"],
  ])("highlights %s as %s", (path, languageId) => {
    expect(pathToLanguageId(path)).toBe(languageId);
  });

  it("highlights TOML with the TOML grammar", () => {
    expect(pathToLanguageId("foo.toml")).toBe("toml");
  });

  it("highlights ERB templates with the ERB grammar, whatever they render", () => {
    expect(pathToLanguageId("x.html.erb")).toBe("erb");
  });

  it("ignores the case of the extension", () => {
    expect(pathToLanguageId("Cargo.TOML")).toBe("toml");
  });

  it("renders unknown extensions as plain text", () => {
    expect(pathToLanguageId("notes.xyz")).toBe("plaintext");
    expect(pathToLanguageId("Makefile")).toBe("plaintext");
  });
});
