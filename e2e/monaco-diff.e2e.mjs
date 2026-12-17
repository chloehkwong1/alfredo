// Smoke test: the Monaco diff renders a real git diff inside the real app.
// Build first with `npm run e2e:build`, then run `npm run test:e2e`.
import { mkdirSync } from "node:fs";
import { createFixtureRepo, writeAppData, launchApp, stopApp } from "./launch.mjs";

const SHOTS = new URL("../.superpowers/e2e/", import.meta.url).pathname;
mkdirSync(SHOTS, { recursive: true });

const byText = (text) => `//*[normalize-space(text())="${text}"]`;
const failures = [];
const check = (name, ok, detail = "") => {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? ` — ${detail}` : ""}`);
  if (!ok) failures.push(name);
};

const { repo } = createFixtureRepo();
writeAppData(repo);
const session = await launchApp();
const { browser } = session;
try {
  await browser.execute(() => {
    localStorage.setItem("alfredo:monaco", "1");
    window.dispatchEvent(new Event("alfredo-diff-renderer-changed"));
  });

  await browser.$(byText("e2e-feature")).waitForExist({ timeout: 30_000 });
  await browser.$(byText("e2e-feature")).click();
  await browser.$(byText("limits.ts")).waitForExist({ timeout: 30_000 });
  await browser.$(byText("limits.ts")).click();

  const editor = browser.$(".monaco-diff-editor");
  const rendered = await editor.waitForExist({ timeout: 30_000 }).then(() => true, () => false);
  check("Monaco diff editor renders the clicked file", rendered);

  if (rendered) {
    await browser.pause(1500); // let Monaco compute the diff and fold unchanged regions
    const state = await browser.execute(() => {
      const ed = document.querySelector(".monaco-diff-editor");
      const box = ed.getBoundingClientRect();
      const numbers = [...ed.querySelectorAll(".editor.modified .line-numbers")].map((n) => n.textContent.trim());
      return {
        height: Math.round(box.height),
        windowHeight: window.innerHeight,
        changedLines: ed.querySelectorAll(".line-insert, .line-delete").length,
        foldedRegions: ed.querySelectorAll(".diff-hidden-lines").length,
        shows46: numbers.includes("46"),
        shows198: numbers.includes("198"),
      };
    });
    check("both changed lines are marked", state.changedLines >= 2, `${state.changedLines} marks`);
    check("unchanged regions are folded", state.foldedRegions >= 2, `${state.foldedRegions} folds`);
    check("the first change (line 46) is in view", state.shows46);
    check("the editor fills the tab", state.height > state.windowHeight / 2, `${state.height}px of ${state.windowHeight}px`);
  }
  await browser.saveScreenshot(`${SHOTS}monaco-diff.png`);
  console.log(`screenshot: ${SHOTS}monaco-diff.png`);
} catch (e) {
  check("test ran to the end", false, e.message.split("\n")[0]);
  await browser.saveScreenshot(`${SHOTS}monaco-diff-failure.png`).catch(() => {});
} finally {
  await stopApp(session);
}
process.exit(failures.length ? 1 : 0);
