import type { Annotation, CommitInfo, DiffFile, PrComment } from "../types";

/**
 * Fixture data for the diff harness. Everything is generated from fixed
 * inputs (no randomness, no clock), so two loads of the same scenario draw
 * the same diff and screenshots stay comparable.
 */

export const SCENARIO_NAMES = ["single", "commit", "large", "translations", "shapes"] as const;
export type ScenarioName = (typeof SCENARIO_NAMES)[number];

export const HARNESS_WORKTREE_ID = "harness-worktree";
export const HARNESS_GIT_USER = "Sam Fixture";
/** The GitHub login of the fixture PR's author, who also writes the replies. */
export const HARNESS_PR_AUTHOR = "sam-fixture";

/** `remove` old lines starting at old line `at` (1-based) give way to `insert`. */
export interface FixtureEdit {
  at: number;
  remove: number;
  insert: string[];
}

export interface FixtureFile {
  path: string;
  oldPath?: string;
  status: DiffFile["status"];
  /** Old side, one entry per line, each keeping its own line ending (as the
   *  backend's hunk lines do). Empty for an added file. */
  originalLines: string[];
  /** In line order, never overlapping. */
  edits: FixtureEdit[];
  binary?: boolean;
  /** Sides the backend sends hunks for but no text and nothing to fetch, as
   *  it does for a side over 5 MB. */
  sidesWithoutText?: readonly ("original" | "modified")[];
  /** Sides over the diff list's 1 MB limit: no text on the list, a blob id
   *  to fetch it by with `get_oversized_diff_content`. */
  oversizedSides?: readonly ("original" | "modified")[];
}

export interface FixtureCommit {
  info: CommitInfo;
  files: FixtureFile[];
}

export interface Scenario {
  /** The branch's diff against its base, in display order. */
  files: FixtureFile[];
  /** The branch's own commits, newest first. */
  commits: FixtureCommit[];
  /** Commits under the branch, on the default branch. */
  upstreamCommits: FixtureCommit[];
  annotations: Annotation[];
  prComments: PrComment[];
}

/** The new side of a fixture file, in the same per-line form as `originalLines`. */
export function newSideLines(file: FixtureFile): string[] {
  const lines: string[] = [];
  let next = 0;
  for (const edit of file.edits) {
    for (; next < edit.at - 1; next++) lines.push(file.originalLines[next]);
    for (const line of edit.insert) lines.push(line);
    next += edit.remove;
  }
  for (; next < file.originalLines.length; next++) lines.push(file.originalLines[next]);
  return lines;
}

// ── Line helpers ─────────────────────────────────────────────────

function terminated(lines: string[], eol = "\n"): string[] {
  return lines.map((line) => line + eol);
}

/** 1-based number of the one line whose text (without line ending) is `text`. */
function lineNumberOf(lines: string[], text: string): number {
  const index = lines.findIndex((line) => line.replace(/\r?\n$/, "") === text);
  if (index === -1) throw new Error(`[harness] fixture line not found: ${text}`);
  return index + 1;
}

function modifiedFile(path: string, originalLines: string[], edits: FixtureEdit[]): FixtureFile {
  return { path, status: "modified", originalLines, edits };
}

function addedFile(path: string, lines: string[]): FixtureFile {
  return { path, status: "added", originalLines: [], edits: [{ at: 1, remove: 0, insert: lines }] };
}

function deletedFile(path: string, lines: string[]): FixtureFile {
  return { path, status: "deleted", originalLines: lines, edits: [{ at: 1, remove: lines.length, insert: [] }] };
}

// ── Generated source, by language ────────────────────────────────

interface SourceShape {
  header: (name: string) => string[];
  /** One repeating unit. Its second line carries the block's number, so the
   *  same line of two different blocks always differs. */
  block: (name: string, n: number) => string[];
}

const SOURCE_SHAPES: Record<string, SourceShape> = {
  ts: {
    // Imports that resolve nowhere: a language service would underline them.
    header: () => [
      'import { clamp } from "./missing-math";',
      'import type { Options } from "./missing-types";',
      "",
    ],
    block: (name, n) => [
      `export function ${name}Step${n}(input: number, options: Options): number {`,
      `  const scaled = input * ${n + 2};`,
      "  return clamp(scaled, 0, options.limit);",
      "}",
      "",
    ],
  },
  tsx: {
    header: () => ['import { useState } from "react";', ""],
    block: (name, n) => [
      `export function ${name}Panel${n}() {`,
      `  const [count, setCount] = useState(${n + 2});`,
      "  return <button onClick={() => setCount(count + 1)}>{count}</button>;",
      "}",
      "",
    ],
  },
  js: {
    header: () => ['"use strict";', ""],
    block: (name, n) => [
      `function ${name}Step${n}(input) {`,
      `  const scaled = input * ${n + 2};`,
      "  return Math.min(scaled, 1000);",
      "}",
      "",
    ],
  },
  rs: {
    header: () => ["use std::collections::HashMap;", ""],
    block: (name, n) => [
      `pub fn ${name}_step_${n}(input: u32, cache: &mut HashMap<u32, u32>) -> u32 {`,
      `    let scaled = input * ${n + 2};`,
      "    *cache.entry(input).or_insert(scaled)",
      "}",
      "",
    ],
  },
  rb: {
    header: () => ["# frozen_string_literal: true", ""],
    block: (name, n) => [
      `def ${name}_step_${n}(input)`,
      `  scaled = input * ${n + 2}`,
      "  scaled.clamp(0, LIMIT)",
      "end",
      "",
    ],
  },
  erb: {
    header: (name) => [`<% content_for :title, "${name}" %>`, ""],
    block: (name, n) => [
      `<section id="${name}-${n}">`,
      `  <h2><%= t(".heading_${n + 2}") %></h2>`,
      `  <%= render "row", index: ${n} if @rows.size > ${n} %>`,
      "</section>",
      "",
    ],
  },
  toml: {
    header: (name) => [`title = "${name}"`, ""],
    block: (name, n) => [
      `[step_${n}]`,
      `retries = ${n + 2}`,
      "enabled = true",
      `label = "${name} step ${n}"`,
      "",
    ],
  },
  yml: {
    header: (name) => [`name: ${name}`, "steps:"],
    block: (name, n) => [
      `  - id: step_${n}`,
      `    timeout_minutes: ${n + 2}`,
      `    run: ./bin/${name} --stage ${n}`,
      "    continue_on_error: false",
    ],
  },
  md: {
    header: (name) => [`# ${name}`, ""],
    block: (_name, n) => [
      `## Step ${n}`,
      `Retry up to ${n + 2} times before reporting it.`,
      "",
      `- [ ] Run stage ${n} and check the output.`,
      "",
    ],
  },
  css: {
    header: (name) => [`:root { --${name}-gap: 4px; }`, ""],
    block: (name, n) => [
      `.${name}-row-${n} {`,
      `  padding: ${n + 2}px 8px;`,
      "  color: var(--text-primary);",
      "}",
      "",
    ],
  },
};

const BLOCKS_PER_FILE = 14;

/** Identifier for generated code, taken from the file's base name. */
function sourceName(path: string): string {
  const base = path.split("/").pop()!.split(".")[0];
  return base.replace(/[^a-zA-Z0-9]+/g, "_").replace(/^(\d)/, "_$1");
}

function sourceShapeFor(path: string): SourceShape {
  const shape = SOURCE_SHAPES[path.split(".").pop()!];
  if (!shape) throw new Error(`[harness] no generated source for ${path}`);
  return shape;
}

function sourceLines(path: string, eol = "\n"): string[] {
  const shape = sourceShapeFor(path);
  const name = sourceName(path);
  const lines = shape.header(name);
  for (let n = 0; n < BLOCKS_PER_FILE; n++) lines.push(...shape.block(name, n));
  return terminated(lines, eol);
}

/**
 * Changes for a generated source file: a one-line change, an added block and
 * (for odd `variant`s) a deleted block. `variant` moves them around so the
 * files of the `commit` scenario do not all look alike.
 */
function sourceEdits(path: string, variant: number, eol = "\n"): FixtureEdit[] {
  const shape = sourceShapeFor(path);
  const name = sourceName(path);
  const headerLength = shape.header(name).length;
  const blockLength = shape.block(name, 0).length;
  const blockStart = (n: number) => headerLength + n * blockLength + 1;

  const changed = 1 + (variant % 3);
  const added = 5 + (variant % 4);
  const edits: FixtureEdit[] = [
    { at: blockStart(changed) + 1, remove: 1, insert: terminated([shape.block(name, changed + 50)[1]], eol) },
    { at: blockStart(added), remove: 0, insert: terminated(shape.block(name, added + 100), eol) },
  ];
  if (variant % 2 === 1) {
    edits.push({ at: blockStart(11), remove: blockLength, insert: [] });
  }
  return edits;
}

function modifiedSourceFile(path: string, variant: number, eol = "\n"): FixtureFile {
  return modifiedFile(path, sourceLines(path, eol), sourceEdits(path, variant, eol));
}

// ── Scenario: single ─────────────────────────────────────────────

const SETTINGS_PANEL_PATH = "src/components/settings/SettingsPanel.tsx";

const SETTINGS_FIELDS = [
  "displayName", "email", "timezone", "language", "theme", "density",
  "notifications", "digest", "shortcuts", "editor", "terminal", "telemetry",
];

function settingsPanelFile(): FixtureFile {
  const lines = [
    'import { useCallback, useMemo, useState } from "react";',
    'import { Button } from "../ui/Button";',
    'import { saveSettings } from "../../api";',
    'import type { Settings } from "../../types";',
    "",
    "interface RowProps {",
    "  label: string;",
    "  value: string;",
    "  onChange: (next: string) => void;",
    "}",
    "",
    "function Row({ label, value, onChange }: RowProps) {",
    "  return (",
    '    <label className="flex items-center gap-2 py-1">',
    '      <span className="w-40 text-xs text-text-secondary">{label}</span>',
    '      <input className="flex-1" value={value} onChange={(e) => onChange(e.target.value)} />',
    "    </label>",
    "  );",
    "}",
    "",
  ];
  for (const field of SETTINGS_FIELDS) {
    const name = field[0].toUpperCase() + field.slice(1);
    lines.push(
      `export function ${name}Setting({ settings }: { settings: Settings }) {`,
      `  const [draft, setDraft] = useState(settings.${field});`,
      ...(field === "email"
        ? [
            "  // TODO: debounce this once the settings API takes partial writes.",
            "  // Until then every keystroke would send the whole settings object,",
            "  // so the row only saves from its button.",
          ]
        : []),
      `  const dirty = useMemo(() => draft !== settings.${field}, [draft, settings.${field}]);`,
      "  const save = useCallback(async () => {",
      "    if (!dirty) return;",
      `    await saveSettings({ ...settings, ${field}: draft });`,
      "  }, [dirty, draft, settings]);",
      "  return (",
      '    <div className="border-b border-border-default px-3 py-2">',
      `      <Row label="${name}" value={draft} onChange={setDraft} />`,
      `      <Button size="sm" disabled={!dirty} onClick={save}>Save ${field}</Button>`,
      "    </div>",
      "  );",
      "}",
      "",
    );
  }

  const saveButton = '      <Button size="sm" disabled={!dirty} onClick={save}>Save terminal</Button>';
  return modifiedFile(SETTINGS_PANEL_PATH, terminated(lines), [
    // A three-line deleted run.
    {
      at: lineNumberOf(lines, "  // TODO: debounce this once the settings API takes partial writes."),
      remove: 3,
      insert: [],
    },
    // A pure addition.
    {
      at: lineNumberOf(lines, "  const dirty = useMemo(() => draft !== settings.density, [draft, settings.density]);"),
      remove: 0,
      insert: terminated([
        "  const reset = useCallback(() => {",
        "    setDraft(settings.density);",
        "  }, [settings.density]);",
        '  const resetLabel = draft === settings.density ? "Saved" : "Reset";',
      ]),
    },
    // A one-word change.
    {
      at: lineNumberOf(lines, saveButton),
      remove: 1,
      insert: terminated([saveButton.replace("Save terminal", "Apply terminal")]),
    },
  ]);
}

function annotation(id: string, lineNumber: number, side: Annotation["side"], text: string): Annotation {
  return {
    id,
    worktreeId: HARNESS_WORKTREE_ID,
    filePath: SETTINGS_PANEL_PATH,
    lineNumber,
    side,
    commitHash: null,
    text,
    createdAt: Date.UTC(2026, 10, 3, 10, 0, 0),
  };
}

function prComment(
  id: number,
  thread: { id: string; resolved: boolean; rootId: number | null },
  line: number,
  side: PrComment["side"],
  author: string,
  body: string,
): PrComment {
  const at = new Date(Date.UTC(2026, 10, 2, 14, id % 60, 0)).toISOString();
  return {
    id,
    author,
    body,
    path: SETTINGS_PANEL_PATH,
    line,
    side,
    resolved: thread.resolved,
    threadId: thread.id,
    inReplyToId: thread.rootId,
    createdAt: at,
    updatedAt: at,
    htmlUrl: `https://github.com/example/harness/pull/4821#discussion_r${id}`,
  };
}

function singleScenario({ foldedThread = false }: ScenarioOptions): Scenario {
  const file = settingsPanelFile();
  const [deletedRun] = file.edits;
  const newSide = newSideLines(file);
  // An unchanged line some fifty lines from the nearest change on either
  // side, so the diff view folds it away.
  const foldedLine = lineNumberOf(newSide, "    await saveSettings({ ...settings, shortcuts: draft });");
  const addedLine = lineNumberOf(newSide, "  const reset = useCallback(() => {");
  const changedLine = lineNumberOf(
    newSide,
    '      <Button size="sm" disabled={!dirty} onClick={save}>Apply terminal</Button>',
  );
  return {
    ...branchOf("Tidy the settings rows", [file]),
    annotations: [
      annotation("harness-annotation-new", addedLine, "new", "Does this need to reset the dirty flag as well?"),
      annotation("harness-annotation-old", deletedRun.at, "old", "Keep this note somewhere: the debounce is still not done."),
    ],
    prComments: [
      prComment(
        9001,
        { id: "PRRT_harness_resolved", resolved: true, rootId: null },
        changedLine,
        "new",
        "robin-reviewer",
        "Every other row says **Save**. Is *Apply* on purpose here?",
      ),
      prComment(
        9002,
        { id: "PRRT_harness_resolved", resolved: true, rootId: 9001 },
        changedLine,
        "new",
        HARNESS_PR_AUTHOR,
        "Yes: the terminal setting takes effect at once, without a restart.",
      ),
      prComment(
        9003,
        { id: "PRRT_harness_open", resolved: false, rootId: null },
        deletedRun.at + 2,
        "old",
        "robin-reviewer",
        "Is there a ticket for the debounce before this comment goes?",
      ),
      ...(foldedThread
        ? [
            prComment(
              9004,
              { id: "PRRT_harness_folded", resolved: false, rootId: null },
              foldedLine,
              "new",
              "robin-reviewer",
              "Not part of this change, but should a failed save say so here?",
            ),
          ]
        : []),
    ],
  };
}

// ── Scenario: commit ─────────────────────────────────────────────

const COMMIT_FILE_KINDS: { dir: string; ext: string }[] = [
  { dir: "src/billing", ext: "ts" },
  { dir: "src/billing/components", ext: "tsx" },
  { dir: "crates/ledger/src", ext: "rs" },
  { dir: "app/models", ext: "rb" },
  { dir: "app/views/invoices", ext: "html.erb" },
  { dir: "config", ext: "yml" },
  { dir: "config", ext: "toml" },
  { dir: "docs/billing", ext: "md" },
  { dir: "styles", ext: "css" },
  { dir: "scripts", ext: "js" },
];

const COMMIT_FILE_STEMS = ["invoice", "ledger", "payout", "refund", "statement", "receipt", "export"];

function commitFiles(): FixtureFile[] {
  const files: FixtureFile[] = [];
  for (let i = 0; i < 39; i++) {
    const { dir, ext } = COMMIT_FILE_KINDS[i % COMMIT_FILE_KINDS.length];
    const stem = `${COMMIT_FILE_STEMS[i % COMMIT_FILE_STEMS.length]}_${String(i + 1).padStart(2, "0")}`;
    const path = `${dir}/${stem}.${ext}`;
    switch (i % 8) {
      case 3:
        files.push(addedFile(path, sourceLines(path)));
        break;
      case 5:
        files.push(deletedFile(path, sourceLines(path)));
        break;
      case 7:
        files.push({
          ...modifiedSourceFile(path, i),
          status: "renamed",
          oldPath: `${dir}/legacy_${stem}.${ext}`,
        });
        break;
      default:
        files.push(modifiedSourceFile(path, i));
    }
  }
  // A binary file arrives with no hunks and no text on either side.
  files.splice(20, 0, { path: "assets/invoice-logo.png", status: "modified", originalLines: [], edits: [], binary: true });
  return files;
}

function commitScenario(): Scenario {
  const files = commitFiles();
  return {
    files,
    commits: [
      fixtureCommit(
        0,
        "Split billing exports into one writer per format\n\n" +
          "The single exporter had grown a branch for every format. Each format now has\n" +
          "its own writer behind a shared interface, and the views, models and config\n" +
          "that named the old exporter follow it.\n\n" +
          "The ledger crate keeps its public API; only the step functions move.",
        HARNESS_GIT_USER,
        files,
      ),
      fixtureCommit(1, "Add the statement writer", HARNESS_GIT_USER, [
        modifiedSourceFile("src/billing/statement_writer.ts", 2),
        addedFile("docs/billing/statement_writer.md", sourceLines("docs/billing/statement_writer.md")),
        modifiedSourceFile("config/billing.yml", 4),
      ]),
      fixtureCommit(2, "Name the ledger steps after what they compute", "Robin Reviewer", [
        modifiedSourceFile("crates/ledger/src/steps.rs", 1),
        modifiedSourceFile("app/models/ledger_entry.rb", 3),
      ]),
    ],
    upstreamCommits: upstreamCommits(),
    annotations: [],
    prComments: [],
  };
}

// ── Scenario: large ──────────────────────────────────────────────

/** A JSON object of `lineCount` lines: braces on the first and last, one entry per line between. */
function jsonObjectLines(lineCount: number, entry: (n: number) => string): string[] {
  const lines = ["{"];
  for (let n = 2; n < lineCount; n++) {
    lines.push(`  ${entry(n)}${n === lineCount - 1 ? "" : ","}`);
  }
  lines.push("}");
  return terminated(lines);
}

/** One-line changes: each line in `lineNumbers` is replaced by `change(line)`. */
function oneLineChanges(lines: string[], lineNumbers: number[], change: (line: string) => string): FixtureEdit[] {
  return lineNumbers.map((at) => ({ at, remove: 1, insert: [change(lines[at - 1])] }));
}

function largeScenario(): Scenario {
  const catalog = jsonObjectLines(
    16_000,
    (n) => `"sku_${String(n).padStart(5, "0")}": { "price": ${1000 + (n % 900)}, "stock": ${n % 60} }`,
  );
  const catalogChanges = Array.from({ length: 18 }, (_, k) => 500 + k * 850);

  const permissions = terminated(
    Array.from(
      { length: 6_000 },
      (_, i) => `export const PERMISSION_${String(i + 1).padStart(4, "0")} = "role:viewer";`,
    ),
  );
  const everyOtherLine = Array.from({ length: 3_000 }, (_, k) => 2 * (k + 1));

  return branchOf("Reprice the catalog and widen the generated permissions", [
    modifiedFile(
      "data/catalog.json",
      catalog,
      oneLineChanges(catalog, catalogChanges, (line) => line.replace(/"price": (\d+)/, '"price": 9$1')),
    ),
    modifiedFile(
      "src/generated/permissions.ts",
      permissions,
      oneLineChanges(permissions, everyOtherLine, (line) => line.replace("role:viewer", "role:editor")),
    ),
  ]);
}

// ── Scenario: translations ───────────────────────────────────────

function translationsScenario(): Scenario {
  // 10,950 lines of 134 bytes: 1.4 MB a side.
  const copy = jsonObjectLines(
    10_950,
    (n) =>
      `"screens.booking.step_${String(n).padStart(5, "0")}.helper_text": ` +
      `"Helper copy for step ${String(n).padStart(5, "0")}: tell the worker what happens after they confirm the shift."`,
  );
  const changed = [1_200, 3_400, 5_600, 7_800, 10_000];
  return branchOf("Reword five booking helper texts", [
    {
      ...modifiedFile(
        "config/locales/en.json",
        copy,
        oneLineChanges(copy, changed, (line) => line.replace("tell the worker", "show the worker")),
      ),
      oversizedSides: ["original", "modified"],
    },
  ]);
}

// ── Scenario: shapes ─────────────────────────────────────────────

function withoutTrailingNewline(lines: string[]): string[] {
  const trimmed = [...lines];
  while (trimmed[trimmed.length - 1].trim() === "") trimmed.pop();
  trimmed[trimmed.length - 1] = trimmed[trimmed.length - 1].replace(/\r?\n$/, "");
  return trimmed;
}

function noTrailingNewlineFile(): FixtureFile {
  const path = "shapes/no_trailing_newline.ts";
  const lines = withoutTrailingNewline(sourceLines(path));
  return modifiedFile(path, lines, [
    ...sourceEdits(path, 0),
    // The last line changes too, and still has no newline after it.
    { at: lines.length, remove: 1, insert: ["} // end of file"] },
  ]);
}

function singleLineFile(): FixtureFile {
  let line = "";
  for (let n = 0; line.length < 400 * 1024; n++) {
    line += `function f${n}(a,b){return a*${n}+b};`;
  }
  return modifiedFile("shapes/bundle.min.js", [`${line}\n`], [
    { at: 1, remove: 1, insert: [`${line.replace("function f4000(a,b)", "function f4000(a,b,c)")}\n`] },
  ]);
}

/**
 * A carriage return on its own inside line 3. Git and the backend end a line
 * at "\n" only, so the entries here, and the hunks numbered from them, count
 * that line as one. Whatever draws the file must number lines 6 and 10 the same.
 */
function bareCarriageReturnFile(): FixtureFile {
  const lines = terminated([
    "Release checklist",
    "",
    "upload: 40%\rupload: 100%",
    "",
    "1. Tag the build",
    "2. Wait for CI",
    "3. Publish the draft",
    "4. Check the updater feed",
    "5. Post in the channel",
    "6. Close the milestone",
    "7. Archive the worktree",
    "",
    "Notes go under this line.",
  ]);
  return modifiedFile("shapes/bare_cr.txt", lines, [
    { at: 6, remove: 1, insert: terminated(["2. Wait for CI on both platforms"]) },
    { at: 10, remove: 1, insert: terminated(["6. Close the milestone and the release issue"]) },
  ]);
}

/**
 * Rails-style Ruby where `end` is a method name and a keyword argument as
 * well as the end of a block: `shift.end`, `range.end`, `end: value`.
 */
function rubyEndWordsFile(): FixtureFile {
  const lines = terminated([
    "class ShiftSummary",
    "  def initialize(shift, range)",
    "    @shift = shift",
    "    @range = range",
    "  end",
    "",
    "  def overtime?",
    "    shift.end > range.end",
    "  end",
    "",
    "  def overlapping",
    "    Shift.where(start: range.begin, end: range.end).find_each do |other|",
    "      yield other if other.end > shift.start",
    "    end",
    "  end",
    "",
    "  def label",
    "    finish = shift.end",
    "    \"#{shift.start.strftime('%H:%M')} to #{finish.strftime('%H:%M')}\"",
    "  end",
    "",
    "  private",
    "",
    "  attr_reader :shift, :range",
    "end",
  ]);
  return modifiedFile("shapes/shift.rb", lines, [
    { at: 8, remove: 1, insert: terminated(["    shift.end > range.end + grace_period"]) },
    {
      at: 12,
      remove: 1,
      insert: terminated(["    Shift.active.where(start: range.begin, end: range.end).find_each do |other|"]),
    },
    { at: 18, remove: 1, insert: terminated(["    finish = shift.end || range.end"]) },
  ]);
}

/** The only change is how far two lines are indented. */
function reindentedFile(): FixtureFile {
  const lines = terminated([
    "def settle(invoices):",
    "    total = 0",
    "    for invoice in invoices:",
    "        if invoice.paid:",
    "            continue",
    "        total += invoice.amount",
    "        invoice.mark_settled()",
    "    return total",
    "",
    "",
    "def report(invoices):",
    "    return f\"{settle(invoices):.2f}\"",
  ]);
  return modifiedFile("shapes/reindent.py", lines, [
    {
      at: 6,
      remove: 2,
      insert: terminated(["            total += invoice.amount", "            invoice.mark_settled()"]),
    },
  ]);
}

function shapesScenario(): Scenario {
  return branchOf("One file of every awkward shape", [
    addedFile("shapes/added.ts", sourceLines("shapes/added.ts")),
    // Two imports and five functions.
    deletedFile("shapes/removed.ts", sourceLines("shapes/removed.ts").slice(0, 28)),
    noTrailingNewlineFile(),
    modifiedSourceFile("shapes/crlf.js", 1, "\r\n"),
    modifiedSourceFile("shapes/config.toml", 2),
    modifiedSourceFile("shapes/show.html.erb", 3),
    modifiedSourceFile("shapes/invoice.rb", 4),
    modifiedSourceFile("shapes/pipeline.yml", 5),
    modifiedSourceFile("shapes/NOTES.md", 6),
    modifiedSourceFile("shapes/parser.rs", 7),
    bareCarriageReturnFile(),
    rubyEndWordsFile(),
    reindentedFile(),
    // A changed file whose new side arrives without text.
    { ...modifiedSourceFile("shapes/original_only.ts", 8), sidesWithoutText: ["modified"] },
    // Last, so a renderer that struggles with it only meets it on scroll.
    singleLineFile(),
  ]);
}

// ── Commits ──────────────────────────────────────────────────────

/** Forty hex characters that depend only on `n`. */
function commitHash(n: number): string {
  let hash = "";
  for (let part = 1; part <= 5; part++) {
    hash += (((n + 1) * part * 2654435761) >>> 0).toString(16).padStart(8, "0");
  }
  return hash;
}

function fixtureCommit(n: number, message: string, author: string, files: FixtureFile[]): FixtureCommit {
  const hash = commitHash(n);
  return {
    info: {
      hash,
      shortHash: hash.slice(0, 7),
      message,
      author,
      // Seconds. Old enough that the app shows a date, not "3h ago".
      timestamp: Date.UTC(2026, 10, 2, 9, 0, 0) / 1000 - n * 5400,
    },
    files,
  };
}

function upstreamCommits(): FixtureCommit[] {
  return [
    fixtureCommit(10, "Bump the ledger crate to 2.4", "Robin Reviewer", [
      modifiedSourceFile("crates/ledger/Cargo.toml", 0),
    ]),
    fixtureCommit(11, "Document the release steps", "Alex Upstream", [
      modifiedSourceFile("docs/RELEASING.md", 1),
    ]),
  ];
}

/** A branch whose one commit holds every file of its diff, with nothing written on it yet. */
function branchOf(message: string, files: FixtureFile[]): Scenario {
  return {
    files,
    commits: [fixtureCommit(0, message, HARNESS_GIT_USER, files)],
    upstreamCommits: upstreamCommits(),
    annotations: [],
    prComments: [],
  };
}

export interface ScenarioOptions {
  /** `single` only: one more open PR thread, on an unchanged new-side line
   *  that is far from every change, where the diff view folds the lines away. */
  foldedThread?: boolean;
}

export function buildScenario(name: ScenarioName, options: ScenarioOptions = {}): Scenario {
  switch (name) {
    case "single":
      return singleScenario(options);
    case "commit":
      return commitScenario();
    case "large":
      return largeScenario();
    case "translations":
      return translationsScenario();
    case "shapes":
      return shapesScenario();
  }
}
