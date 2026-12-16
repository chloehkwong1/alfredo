import { describe, it, expect } from "vitest";
import { diffToTexts } from "./decorations";
import { pathToLanguageId } from "./languages";
import type { DiffFile } from "../../types";

const file = (overrides: Partial<DiffFile>): DiffFile => ({
  path: "x.ts",
  status: "modified",
  additions: 0,
  deletions: 0,
  hunks: [],
  ...overrides,
});

describe("diffToTexts", () => {
  it("returns empty strings when content is absent", () => {
    expect(diffToTexts(file({}))).toEqual({ original: "", modified: "" });
  });

  it("passes through both sides when present", () => {
    const result = diffToTexts(
      file({ originalContent: "a\nb", modifiedContent: "a\nc" }),
    );
    expect(result).toEqual({ original: "a\nb", modified: "a\nc" });
  });

  it("treats added files as empty original", () => {
    const result = diffToTexts(
      file({ status: "added", originalContent: null, modifiedContent: "hello\n" }),
    );
    expect(result).toEqual({ original: "", modified: "hello\n" });
  });

  it("treats deleted files as empty modified", () => {
    const result = diffToTexts(
      file({ status: "deleted", originalContent: "bye\n", modifiedContent: null }),
    );
    expect(result).toEqual({ original: "bye\n", modified: "" });
  });

  it("returns empty strings on both sides for binary/oversized", () => {
    const result = diffToTexts(
      file({ originalContent: null, modifiedContent: null }),
    );
    expect(result).toEqual({ original: "", modified: "" });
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
