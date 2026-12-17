// Parity checks for the Monaco diff view in the real app, run in the
// background. Mirrors docs/superpowers/specs/2026-12-16-monaco-diff-parity-checklist.md
// where a test can reach it. Input is synthetic (the WebDriver plugin dispatches
// DOM events), so these checks cover the app's logic in WKWebView, not macOS
// native input. Build first with `npm run e2e:build`.
import { execFileSync } from "node:child_process";
import { mkdirSync, rmSync, writeFileSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { E2E_ROOT, FAKE_HOME, writeAppData, launchApp, stopApp } from "./launch.mjs";

const SHOTS = new URL("../.superpowers/e2e/", import.meta.url).pathname;
mkdirSync(SHOTS, { recursive: true });
const results = [];
const record = (id, name, status, detail = "") => {
  results.push({ id, name, status, detail });
  console.log(`${status.padEnd(4)} ${String(id).padStart(2)}  ${name}${detail ? ` — ${detail}` : ""}`);
};
const pass = (id, name, ok, detail) => record(id, name, ok ? "PASS" : "FAIL", detail);
const skip = (id, name, why) => record(id, name, "SKIP", why);

// ── Fixture ─────────────────────────────────────────────────────────────────
const git = (cwd, ...args) => execFileSync("git", args, { cwd, stdio: "pipe" }).toString();
const write = (root, path, text) => {
  mkdirSync(join(root, path, ".."), { recursive: true });
  writeFileSync(join(root, path), text);
};
const lines = (n, fn) => Array.from({ length: n }, (_, i) => fn(i + 1)).join("\n") + "\n";
const limits = (changed) => lines(80, (i) => `export function step${i}(input: number): number {\n  return Math.min(input, ${changed && (i === 12 || i === 50) ? i * 3 : i * 2});\n}\n`);
const translations = (changed) => "{\n" + lines(14000, (i) => `  "screens.booking.step_${String(i).padStart(5, "0")}.helper_text": "Texte d'aide pour l'étape ${i} : ce qui se passe après la confirmation de ${changed && (i === 7000 || i === 9000) ? "la mission" : "l'équipe"}.",`) + '  "end": true\n}\n';
const big = (changed) => lines(10000, (i) => `export const ROW_${i} = ${changed && i % 2500 === 0 ? i + 1 : i};`);
const reindent = (changed) => `def total(items):\n    result = 0\n    for item in items:\n${changed ? "      " : "        "}result += item\n${changed ? "      " : "        "}result += 0\n    return result\n` + lines(40, (i) => `# filler ${i}`);

function createFixture() {
  rmSync(E2E_ROOT, { recursive: true, force: true });
  const bin = join(FAKE_HOME, ".local/bin");
  mkdirSync(bin, { recursive: true });
  writeFileSync(join(bin, "claude"), "#!/bin/sh\necho 'stub claude for Alfredo e2e'\nexec sleep 86400\n", { mode: 0o755 });
  const repo = join(E2E_ROOT, "repo");
  mkdirSync(repo, { recursive: true });
  git(repo, "init", "-q", "-b", "main");
  git(repo, "config", "user.email", "e2e@example.invalid");
  git(repo, "config", "user.name", "Alfredo E2E");
  write(repo, "src/limits.ts", limits(false));
  write(repo, "config/locales/fr.json", translations(false));
  write(repo, "data/big.ts", big(false));
  write(repo, "src/reindent.py", reindent(false));
  write(repo, "src/remove_me.ts", lines(30, (i) => `export const OLD_${i} = ${i};`));
  write(repo, "src/long_line.ts", lines(20, (i) => `export const SHORT_${i} = ${i};`));
  for (let i = 1; i <= 24; i++) write(repo, `pkg/module_${i}.ts`, lines(60, (j) => `export const M${i}_${j} = ${j};`));
  git(repo, "add", ".");
  git(repo, "commit", "-q", "-m", "base");

  const wt = join(E2E_ROOT, "worktrees", "e2e-feature");
  git(repo, "worktree", "add", "-q", "-b", "e2e-feature", wt);
  write(wt, "src/limits.ts", limits(true));
  write(wt, "config/locales/fr.json", translations(true));
  write(wt, "data/big.ts", big(true));
  write(wt, "src/reindent.py", reindent(true));
  rmSync(join(wt, "src/remove_me.ts"));
  write(wt, "src/added.ts", lines(25, (i) => `export const NEW_${i} = ${i};`));
  write(wt, "src/long_line.ts", lines(20, (i) => (i === 10 ? `export const LONG = "${"wrapped words ".repeat(60)}";` : `export const SHORT_${i} = ${i};`)));
  git(wt, "add", "-A");
  git(wt, "commit", "-q", "-m", "feature changes");
  for (let i = 1; i <= 24; i++) write(wt, `pkg/module_${i}.ts`, lines(60, (j) => `export const M${i}_${j} = ${j === 30 ? j * 10 : j};`));
  git(wt, "commit", "-q", "-am", "touch every module");
  // Working tree: an untracked 3 MB text file and an uncommitted edit.
  write(wt, "notes/untracked_big.txt", lines(60000, (i) => `line ${i} of a large untracked note, padded with words to reach about three megabytes`));
  write(wt, "src/limits.ts", limits(true).replace("Math.min(input, 2);", "Math.min(input, 2); // working tree"));
  return { repo, wt };
}

// ── Helpers ─────────────────────────────────────────────────────────────────
const byText = (t) => `//*[normalize-space(text())="${t}"]`;
async function waitFor(browser, fn, timeout = 15_000, step = 300) {
  const end = Date.now() + timeout;
  let value = await browser.execute(fn);
  while (!value && Date.now() < end) {
    await browser.pause(step);
    value = await browser.execute(fn);
  }
  return value;
}
// Clicks the innermost element whose text is exactly `t`. Done in the page:
// the plugin's element lookup rejects some nodes (code 5) that a click needs.
// With `first`, the first such element on the page (the Uncommitted entry of
// a file listed twice); otherwise the last.
const clickText = async (browser, t, timeout = 15_000, first = false) => {
  await browser.waitUntil(
    () => browser.execute((t, first) => {
      const all = [...document.querySelectorAll("body *")].filter((e) => e.textContent.trim() === t && e.getClientRects().length);
      const innermost = all.filter((e) => !all.some((o) => o !== e && e.contains(o)));
      const el = first ? innermost[0] : innermost.at(-1);
      if (!el) return false;
      const target = el.closest("button, [role=button], a") ?? el;
      setTimeout(() => target.click(), 0);
      return true;
    }, t, first),
    { timeout, interval: 300, timeoutMsg: `no element with text "${t}"` },
  );
};
// Events go out on a timer: a handler that opens a dialog inside the
// plugin's synchronous script call can stall that call past its timeout.
const key = async (browser, k, opts = {}) => {
  await browser.execute((k, opts) => {
    setTimeout(() => {
      const target = document.activeElement ?? document.body;
      target.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...opts }));
    }, 0);
  }, k, opts);
  await browser.pause(150);
};
const openSettings = (browser) =>
  browser.execute(() => {
    setTimeout(() => window.dispatchEvent(new Event("alfredo:settings-open")), 0);
  });
const webContentPids = () => {
  try {
    return execFileSync("pgrep", ["-f", "com.apple.WebKit.WebContent"]).toString().trim().split("\n").filter(Boolean);
  } catch {
    return [];
  }
};
const rssMb = (pids) => {
  if (!pids.length) return 0;
  const out = execFileSync("ps", ["-o", "rss=", "-p", pids.join(",")]).toString();
  return Math.round(out.trim().split(/\s+/).reduce((a, b) => a + Number(b || 0), 0) / 1024);
};
// Opens a file from the Changes panel's file list (rows carry the path as
// `title`; a tab label with the same name does not). With `first`, the
// Uncommitted entry of a file listed twice. Returns once the editors that
// were open before the click are gone and a new one is on the page.
async function openFile(browser, name, first = false) {
  await browser.execute(() => {
    for (const ed of document.querySelectorAll(".monaco-diff-editor, .monaco-editor")) ed.setAttribute("data-e2e-old", "");
  });
  await browser.waitUntil(
    () => browser.execute((n, first) => {
      const rows = [...document.querySelectorAll("span[title]")].filter((e) => (e.title === n || e.title.endsWith(`/${n}`)) && e.getClientRects().length);
      const row = first ? rows[0] : rows.at(-1);
      if (!row) return false;
      const target = row.closest("button, [role=button]") ?? row;
      setTimeout(() => target.click(), 0);
      return true;
    }, name, first),
    { timeout: 15_000, interval: 300, timeoutMsg: `no file row for "${name}"` },
  );
  const opened = await browser.waitUntil(
    () => browser.execute(() =>
      !document.querySelector("[data-e2e-old]") && !!document.querySelector(".monaco-diff-editor, .monaco-editor")),
    { timeout: 20_000, interval: 300 },
  ).then(() => true, () => false);
  if (!opened) console.log(`WARN  ${name}: the previous editor stayed on the page`);
  return opened;
}
// Wait until the open editor satisfies a check, then return its state.
async function stateWhen(browser, predicate, timeout = 12_000) {
  const end = Date.now() + timeout;
  let s = await editorState(browser);
  while (!(s && predicate(s)) && Date.now() < end) {
    await browser.pause(400);
    s = await editorState(browser);
  }
  return s;
}
const editorState = (browser) =>
  browser.execute(() => {
    const ed = document.querySelector(".monaco-diff-editor") ?? document.querySelector(".monaco-editor");
    if (!ed) return null;
    const r = ed.getBoundingClientRect();
    return {
      diff: !!document.querySelector(".monaco-diff-editor"),
      height: Math.round(r.height),
      top: Math.round(r.top),
      win: window.innerHeight,
      inserts: ed.querySelectorAll(".line-insert").length,
      deletes: ed.querySelectorAll(".line-delete").length,
      folds: ed.querySelectorAll(".diff-hidden-lines").length,
      numbers: [...ed.querySelectorAll(".line-numbers")].map((n) => n.textContent.trim()).filter(Boolean),
      unavailable: /Content not available[^\n]*/.exec(document.body.innerText)?.[0] ?? null,
    };
  });

// ── Run ─────────────────────────────────────────────────────────────────────
const { repo, wt } = createFixture();
writeAppData(repo);
const beforePids = new Set(webContentPids());
const session = await launchApp();
const { browser, app } = session;
await browser.setTimeout({ script: 60_000 });
const ourPids = () => [String(app.pid), ...webContentPids().filter((p) => !beforePids.has(p))];

try {
  await browser.$(byText("e2e-feature")).waitForExist({ timeout: 40_000 });
  await browser.execute((on) => {
    localStorage.setItem("alfredo:monaco", on);
    window.dispatchEvent(new Event("alfredo-diff-renderer-changed"));
  }, "1");
  for (let a = 0; a < 3; a++) {
    await clickText(browser, "e2e-feature");
    if (await browser.$(byText("limits.ts")).waitForExist({ timeout: 10_000 }).then(() => true, () => false)) break;
  }

  // 1 — one file fills the tab
  await openFile(browser, "limits.ts");
  let s = await waitFor(browser, () => (document.querySelectorAll(".monaco-diff-editor .line-insert").length >= 2 ? 1 : 0));
  s = await editorState(browser);
  // The page scrolls if any ancestor of the editor can scroll.
  const pageScrolls = await browser.execute(() => {
    for (let el = document.querySelector(".monaco-diff-editor")?.parentElement; el; el = el.parentElement) {
      const o = getComputedStyle(el).overflowY;
      if ((o === "auto" || o === "scroll") && el.scrollHeight > el.clientHeight + 2) return true;
    }
    return false;
  });
  pass(1, "single file fills the tab, own scrollbar", s && s.diff && s.height > s.win * 0.6 && !pageScrolls, s && `${s.height}px of ${s.win}px, page scrolls: ${pageScrolls}`);
  await browser.saveScreenshot(`${SHOTS}parity-01-fill.png`);

  // 2 — 1.4 MB translation file
  await openFile(browser, "fr.json");
  const fr = await waitFor(browser, () => {
    const ed = document.querySelector(".monaco-diff-editor");
    return ed && ed.querySelectorAll(".diff-hidden-lines").length >= 2 ? ed.querySelectorAll(".diff-hidden-lines").length : 0;
  }, 30_000);
  s = await editorState(browser);
  pass(2, "1.4 MB fr.json renders folded, no 'Content not available'", !!fr && !s?.unavailable, `${fr} folds`);

  // 18a — deleted file: one plain editor, red
  await openFile(browser, "remove_me.ts");
  s = await stateWhen(browser, (x) => !x.diff && x.deletes >= 20);
  pass("18a", "deleted file: one plain editor, every line red", s && !s.diff && s.deletes >= 20 && s.inserts === 0, s && `${s.deletes} red, ${s.inserts} green`);
  // 18b — added file
  await openFile(browser, "added.ts");
  s = await stateWhen(browser, (x) => !x.diff && x.inserts >= 20);
  pass("18b", "added file: one plain editor, green, no stray red line", s && !s.diff && s.inserts >= 20 && s.deletes === 0, s && `${s.inserts} green, ${s.deletes} red`);
  // 16 — whitespace-only change
  await openFile(browser, "reindent.py");
  s = await stateWhen(browser, (x) => x.diff && x.inserts >= 2 && x.deletes >= 2);
  pass(16, "indentation-only change shows as a change", s && s.inserts >= 2 && s.deletes >= 2, s && `${s.inserts} green, ${s.deletes} red`);
  // 20 — 10k-line file
  await openFile(browser, "big.ts");
  s = await stateWhen(browser, (x) => x.diff && x.folds >= 3 && x.numbers.length > 5);
  pass(20, "10,000-line file: folded, no empty area", s && s.folds >= 3 && s.numbers.length > 5, s && `${s.folds} folds, ${s.numbers.length} numbered rows drawn`);

  // 10 — theme change
  await openSettings(browser);
  const themeOpened = await browser.waitUntil(() => browser.execute(() => document.body.innerText.includes("Catppuccin Latte")), { timeout: 8000 }).then(() => true, () => false);
  if (themeOpened) {
    await clickText(browser, "Catppuccin Latte");
    await browser.pause(800);
    await key(browser, "Escape");
    await openFile(browser, "limits.ts");
    await browser.pause(800);
    const bg = await browser.execute(() => {
      const ed = document.querySelector(".monaco-editor .monaco-editor-background");
      const page = document.querySelector(".monaco-diff-editor")?.closest(".bg-bg-primary") ?? document.body;
      return { ed: ed && getComputedStyle(ed).backgroundColor, page: getComputedStyle(page).backgroundColor, theme: document.documentElement.getAttribute("data-theme") };
    });
    pass(10, "theme change: diff background matches the app", bg.ed === bg.page && bg.theme === "catppuccin-latte", `${bg.theme}: editor ${bg.ed}, page ${bg.page}`);
    await browser.saveScreenshot(`${SHOTS}parity-10-theme.png`);
    await openSettings(browser);
    if (await browser.waitUntil(() => browser.execute(() => document.body.innerText.includes("Warm Dark")), { timeout: 5000 }).then(() => true, () => false)) {
      await clickText(browser, "Warm Dark");
      await key(browser, "Escape");
    }
  } else {
    pass(10, "theme change: diff background matches the app", false, "settings dialog did not open");
  }

  // 6 — gutter "+" starts a comment; the saved comment shows under the line
  await openFile(browser, "limits.ts");
  await waitFor(browser, () => document.querySelectorAll(".monaco-diff-editor .line-insert").length >= 2 ? 1 : 0);
  const plus = await browser.execute(() => {
    const ed = document.querySelector(".monaco-diff-editor .editor.modified");
    const row = [...ed.querySelectorAll(".margin-view-overlays > div")].find((d) => d.querySelector(".line-numbers")?.textContent.trim() === "46");
    if (!row) return null;
    const r = row.getBoundingClientRect();
    const target = document.elementFromPoint(r.left + 4, r.top + r.height / 2) ?? row;
    const opts = { bubbles: true, clientX: r.left + 30, clientY: r.top + r.height / 2, buttons: 0 };
    target.dispatchEvent(new MouseEvent("mousemove", opts));
    const lane = row.getBoundingClientRect();
    const num = row.querySelector(".line-numbers");
    const nr = num.getBoundingClientRect();
    const at = { bubbles: true, cancelable: true, clientX: nr.left + nr.width / 2, clientY: nr.top + nr.height / 2, button: 0, buttons: 1, detail: 1 };
    num.dispatchEvent(new MouseEvent("mousemove", { ...at, buttons: 0 }));
    num.dispatchEvent(new MouseEvent("mousedown", at));
    num.dispatchEvent(new MouseEvent("mouseup", { ...at, buttons: 0 }));
    return { lane: Math.round(lane.top) };
  });
  const input = await browser.$('//textarea[contains(@placeholder,"comment for the agent")]').waitForExist({ timeout: 6000 }).then(() => true, () => false);
  if (input) {
    await browser.$('//textarea[contains(@placeholder,"comment for the agent")]').setValue("e2e comment on line 46");
    await key(browser, "Enter", { metaKey: true });
    const zone = await waitFor(browser, () => [...document.querySelectorAll(".alfredo-monaco-zone")].some((z) => z.innerText.includes("e2e comment on line 46")) ? 1 : 0, 6000);
    pass(6, "line-number click opens the comment box; saved comment shows under the line", !!zone);
  } else {
    pass(6, "line-number click opens the comment box; saved comment shows under the line", false, plus ? "comment box did not open (synthetic mouse events may not reach Monaco)" : "line 46 not drawn");
  }

  // 3 — edit on disk updates the open diff, scroll stays. The Uncommitted
  // entry: the Committed one rightly ignores working-tree edits.
  await openFile(browser, "limits.ts", true);
  await browser.pause(1000);
  const before = await browser.execute(() => {
    return { ins: document.querySelectorAll(".monaco-diff-editor .line-insert").length, text: document.querySelector(".monaco-diff-editor")?.innerText.replace(/\u00a0/g, " ").includes("second edit") };
  });
  writeFileSync(join(wt, "src/limits.ts"), readFileSync(join(wt, "src/limits.ts"), "utf8").replace("Math.min(input, 4);", "Math.min(input, 4); // second edit"));
  // The test window never has focus, so the uncommitted poll runs every 30 s
  // (3 s × the unfocused slowdown of 10), not every 3 s.
  const t3 = Date.now();
  const updated = await waitFor(browser, () => (document.querySelector(".monaco-diff-editor")?.innerText.replace(/\u00a0/g, " ").includes("second edit") ? 1 : 0), 45_000, 500);
  pass(3, "an edit on disk shows in the open diff within the unfocused poll (30 s)", !!updated && !before.text, updated ? `after ${Math.round((Date.now() - t3) / 1000)} s` : "not within 45 s");

  // 4 — keyboard with focus in the code (synthetic keydown on Monaco's input)
  await browser.execute(() => {
    const input = document.querySelector(".monaco-diff-editor .editor.modified textarea, .monaco-diff-editor .editor.modified .native-edit-context");
    input?.focus();
  });
  const focusIn = await browser.execute(() => !!document.activeElement?.closest(".monaco-editor"));
  await key(browser, "/");
  const searchOpen = await waitFor(browser, () => (document.querySelector('input[placeholder*="Search in diffs"]') ? 1 : 0), 3000);
  await key(browser, "Escape");
  pass(4, "with focus in the code, '/' opens Alfredo's search (synthetic key)", focusIn && !!searchOpen, `focus in code: ${focusIn}`);

  // 11–15 — many-file commit view
  await clickText(browser, "Commits");
  await browser.waitUntil(
    () => browser.execute(() => {
      const el = [...document.querySelectorAll("body *")].reverse().find((e) => e.textContent.includes("touch every module") && e.getClientRects().length);
      if (!el) return false;
      const target = el.closest("button, [role=button], li, a") ?? el;
      setTimeout(() => target.click(), 0);
      return true;
    }),
    { timeout: 15_000, interval: 300, timeoutMsg: "commit 'touch every module' not listed" },
  );
  await browser.pause(1500);
  await clickText(browser, "Expand all", 5000).catch(() => {});
  await browser.pause(2500);
  const memBefore = rssMb(ourPids());
  const scroll = await browser.execute(async () => {
    const sc = document.querySelector("[data-changes-scroller]");
    if (!sc) return null;
    sc.style.overflowAnchor = "none";
    const frames = [];
    let maxEditors = 0;
    let last = performance.now();
    for (let i = 0; i < 80 && sc.scrollTop < sc.scrollHeight - sc.clientHeight - 2; i++) {
      sc.scrollTop += 500;
      await new Promise((r) => requestAnimationFrame(r));
      const now = performance.now();
      frames.push(now - last);
      last = now;
      maxEditors = Math.max(maxEditors, document.querySelectorAll(".monaco-editor").length);
    }
    frames.sort((a, b) => a - b);
    return { cards: sc.children.length, maxEditors, p50: Math.round(frames[Math.floor(frames.length / 2)]), p95: Math.round(frames[Math.floor(frames.length * 0.95)]), steps: frames.length };
  });
  // Frame times from a window nobody sees are not a smoothness measure: a
  // number to compare between runs, not a pass.
  record(11, "many-file commit: Expand all, then scroll to the end", scroll ? "INFO" : "FAIL", scroll ? `${scroll.steps} steps, frame p50 ${scroll.p50} ms, p95 ${scroll.p95} ms` : "no page of cards");
  const far = await browser.execute(async () => {
    await new Promise((r) => setTimeout(r, 1500));
    const sc = document.querySelector("[data-changes-scroller]");
    if (!sc) return null;
    const view = sc.getBoundingClientRect();
    let farCards = 0;
    let farWithEditor = 0;
    for (const card of sc.children) {
      const r = card.getBoundingClientRect();
      const distance = r.bottom < view.top ? view.top - r.bottom : r.top > view.bottom ? r.top - view.bottom : 0;
      if (distance > 2000) {
        farCards++;
        if (card.querySelector(".monaco-editor")) farWithEditor++;
      }
    }
    return { farCards, farWithEditor };
  });
  pass("11b", "cards far out of view (> 2000 px) hold no editor", !!far && far.farCards > 0 && far.farWithEditor === 0, far ? `${far.farWithEditor} of ${far.farCards} far cards still hold an editor` : "no page of cards");
  const steady = await browser.execute(async () => {
    const sc = document.querySelector("[data-changes-scroller]");
    if (!sc) return null;
    sc.scrollTop = Math.floor(sc.scrollHeight / 2);
    await new Promise((r) => setTimeout(r, 1500));
    const card = [...sc.children].find((c) => c.getBoundingClientRect().bottom > sc.getBoundingClientRect().top + 50);
    if (!card) return null;
    const t0 = card.getBoundingClientRect().top;
    sc.scrollTop -= 300;
    await new Promise((r) => setTimeout(r, 1500));
    return { moved: Math.round(card.getBoundingClientRect().top - t0) };
  });
  pass(12, "scrolling up 300 px moves the page exactly 300 px (no jumps)", !!steady && Math.abs(steady.moved - 300) <= 2, steady ? `moved ${steady.moved} px` : "no page of cards");

  await key(browser, "f", { metaKey: true });
  const search = await browser.$('//input[contains(@placeholder,"Search in diffs")]').waitForExist({ timeout: 4000 }).then(() => true, () => false);
  if (search) {
    await browser.$('//input[contains(@placeholder,"Search in diffs")]').setValue("M20_30");
    await browser.pause(400);
    await browser.execute(() => document.querySelector('input[placeholder*="Search in diffs"]').dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })));
    const centred = await waitFor(browser, () => {
      const a = document.querySelector(".alfredo-monaco-search-match-active");
      const sc = document.querySelector("[data-changes-scroller]");
      if (!a || !sc) return 0;
      const r = sc.getBoundingClientRect();
      const y = a.getBoundingClientRect().top;
      return y > r.top + r.height * 0.25 && y < r.bottom - r.height * 0.25 ? 1 : 0;
    }, 10_000);
    pass(14, "search Enter brings the match into the middle, across files", !!centred);
    await key(browser, "Escape");
  } else {
    pass(14, "search Enter brings the match into the middle, across files", false, "search bar did not open");
  }

  await clickText(browser, "Close all changes").catch(() => {});
  await browser.pause(60_000);
  const memAfter = rssMb(ourPids());
  record(15, "memory a minute after closing the diff tabs (app + every WebKit page process started during the run)", "INFO", `${memBefore} MB while open → ${memAfter} MB after close`);

  // 17 — untracked 3 MB file (working tree, on-demand fetch). Runs last:
  // leaving this file froze the page in every run so far.
  await clickText(browser, "Files", 5000).catch(() => {});
  const untracked = await browser.$(byText("untracked_big.txt")).waitForExist({ timeout: 15_000 }).then(() => true, () => false);
  if (untracked) {
    await openFile(browser, "untracked_big.txt");
    const drawn = await waitFor(browser, () => document.querySelectorAll(".monaco-editor .line-insert").length > 5 ? 1 : 0, 30_000);
    s = await editorState(browser);
    pass(17, "untracked 3 MB text file shows as added", !!drawn && !s?.unavailable, s?.unavailable ?? `${s?.inserts} green rows drawn`);
  } else {
    pass(17, "untracked 3 MB text file shows as added", false, "file not listed in Changes");
  }

  if (untracked) {
    await clickText(browser, "added.ts").catch(() => {});
    await browser.setTimeout({ script: 10_000 });
    const t0 = Date.now();
    let alive = false;
    while (!alive && Date.now() - t0 < 90_000) {
      alive = await browser.execute(() => true).then(() => true, () => false);
      if (!alive) await browser.pause(1000);
    }
    const s17b = Math.round((Date.now() - t0) / 1000);
    pass("17b", "leaving the 3 MB file for added.ts: the page answers within 5 s", alive && s17b <= 5, alive ? `${s17b} s` : "page frozen for 90 s");
    await openFile(browser, "untracked_big.txt");
    await browser.pause(3000);
    await clickText(browser, "limits.ts").catch(() => {});
    const t1 = Date.now();
    let alive2 = false;
    while (!alive2 && Date.now() - t1 < 90_000) {
      alive2 = await browser.execute(() => true).then(() => true, () => false);
      if (!alive2) await browser.pause(1000);
    }
    const s17c = Math.round((Date.now() - t1) / 1000);
    pass("17c", "leaving the 3 MB file for the Committed limits.ts: the page answers within 5 s", alive2 && s17c <= 5, alive2 ? `${s17c} s` : "page frozen for 90 s");
  }
  // 21 — a huge file in the all-files view: a notice, not a 2-million-pixel
  // card (taking one down froze WebKit for minutes), and Open shows it alone.
  if (untracked) {
    await openFile(browser, "untracked_big.txt");
    await key(browser, "Escape");
    const card = await browser.waitUntil(
      () => browser.execute(() => {
        const row = [...document.querySelectorAll("[data-changes-scroller] > *")].find((c) => c.textContent.includes("untracked_big.txt"));
        if (!row) return null;
        row.scrollIntoView({ block: "start" });
        return { notice: /Large file: [\d,]+ lines/.test(row.textContent), tallest: Math.max(0, ...[...document.querySelectorAll(".monaco-editor")].map((e) => e.offsetHeight)) };
      }).then((r) => (r && r.notice ? r : false)),
      { timeout: 15_000, interval: 500 },
    ).catch(() => null);
    const tallest = card ? card.tallest : await browser.execute(() => Math.max(0, ...[...document.querySelectorAll(".monaco-editor")].map((e) => e.offsetHeight))).catch(() => -1);
    pass(21, "all-files view: the 60,000-line file shows a notice, no giant editor", !!card && tallest < 100_000, `tallest editor ${tallest}px`);
    await clickText(browser, "limits.ts").catch(() => {});
    const t2 = Date.now();
    let alive3 = false;
    await browser.setTimeout({ script: 10_000 });
    while (!alive3 && Date.now() - t2 < 90_000) {
      alive3 = await browser.execute(() => true).then(() => true, () => false);
      if (!alive3) await browser.pause(1000);
    }
    const s21b = Math.round((Date.now() - t2) / 1000);
    pass("21b", "all-files view, then a click on another file: the page answers within 5 s", alive3 && s21b <= 5, alive3 ? `${s21b} s` : "page frozen for 90 s");
    if (alive3) {
      await key(browser, "Escape");
      await clickText(browser, "Open file", 15_000).catch(() => {});
      const opened = await waitFor(browser, () => {
        const ed = document.querySelector(".monaco-editor");
        return ed && ed.offsetHeight < 2000 && ed.querySelectorAll(".line-insert").length > 5 ? 1 : 0;
      }, 20_000);
      pass("21c", "Open file shows the huge file on its own", !!opened);
    }
  }
  skip(5, "⌘C copies a code selection", "uses the system clipboard; left for you");
  skip(7, "split view old-side comment / inline above the block", "checked in the Chrome harness; synthetic hover on the left gutter not attempted here");
  skip(8, "PR thread reply / resolve", "needs a GitHub PR; the fixture repo has no remote");
  skip(9, "jump to a PR comment", "needs a GitHub PR");
  skip(13, "PR reply draft survives scrolling away", "needs a GitHub PR");
  skip(19, "wrapped long line: '+' on the first row only", "needs real hover; synthetic hover not reliable for this");
  await browser.saveScreenshot(`${SHOTS}parity-final.png`);
} catch (e) {
  record("!", "parity run stopped", "FAIL", e.message.split("\n")[0]);
  await browser.saveScreenshot(`${SHOTS}parity-failure.png`).catch(() => {});
} finally {
  await stopApp(session);
}
writeFileSync(`${SHOTS}parity-results.json`, JSON.stringify(results, null, 2));
process.exit(results.some((r) => r.status === "FAIL") ? 1 : 0);
