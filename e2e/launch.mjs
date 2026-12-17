// Starts the WebDriver-enabled debug build on a throwaway repo. The app runs
// with its own identifier (com.alfredo.e2e) and a throwaway HOME, so it never
// touches the installed or dev app, your ~/.claude, or your shell setup. A stub
// `claude` on the fake HOME's ~/.local/bin (first on the app's agent PATH, see
// augmented_path in src-tauri/src/platform.rs) stands in for Claude Code.
import { execFileSync, spawn } from "node:child_process";
import { chmodSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { remote } from "webdriverio";

export const APP_BINARY = new URL("../src-tauri/target/debug/alfredo", import.meta.url).pathname;
export const E2E_ROOT = join(tmpdir(), "alfredo-e2e");
export const FAKE_HOME = join(E2E_ROOT, "home");
export const APP_DATA = join(FAKE_HOME, "Library/Application Support/com.alfredo.e2e");
const PORT = Number(process.env.E2E_WEBDRIVER_PORT ?? 4445);

const git = (cwd, ...args) => execFileSync("git", args, { cwd, stdio: "pipe" }).toString();

function sourceFile(changed) {
  const lines = [];
  for (let i = 1; i <= 80; i++) {
    const limit = changed && (i === 12 || i === 50) ? i * 3 : i * 2;
    lines.push(`export function step${i}(input: number): number {`, `  return Math.min(input, ${limit});`, `}`, ``);
  }
  return lines.join("\n");
}

/** A repo with one worktree whose branch changes two lines of src/limits.ts. */
export function createFixtureRepo() {
  const root = E2E_ROOT;
  rmSync(root, { recursive: true, force: true });
  const bin = join(FAKE_HOME, ".local/bin");
  mkdirSync(bin, { recursive: true });
  writeFileSync(join(bin, "claude"), "#!/bin/sh\necho 'stub claude for Alfredo e2e'\nexec sleep 86400\n");
  chmodSync(join(bin, "claude"), 0o755);
  const repo = join(root, "repo");
  mkdirSync(join(repo, "src"), { recursive: true });
  git(repo, "init", "-q", "-b", "main");
  git(repo, "config", "user.email", "e2e@example.invalid");
  git(repo, "config", "user.name", "Alfredo E2E");
  writeFileSync(join(repo, "src/limits.ts"), sourceFile(false));
  git(repo, "add", ".");
  git(repo, "commit", "-q", "-m", "base");
  const worktree = join(root, "worktrees", "e2e-feature");
  git(repo, "worktree", "add", "-q", "-b", "e2e-feature", worktree);
  writeFileSync(join(worktree, "src/limits.ts"), sourceFile(true));
  git(worktree, "commit", "-q", "-am", "raise two limits");
  return { root, repo, worktree };
}

/** A fresh profile for com.alfredo.e2e that already knows the fixture repo. */
export function writeAppData(repo, extra = {}) {
  rmSync(APP_DATA, { recursive: true, force: true });
  mkdirSync(APP_DATA, { recursive: true });
  writeFileSync(join(APP_DATA, "app.json"), JSON.stringify({
    repos: [{ path: repo, mode: "worktree" }],
    activeRepo: repo,
    selectedRepos: [repo],
    hasSeenOrientation: true,
    whatsNewLastSeen: "99.0.0",
    archiveAfterDays: null,
    deleteAfterDays: null,
    autoPullReviewRequests: false,
    autoSyncNativeStacks: false,
    ...extra,
  }, null, 2));
}

export async function launchApp() {
  const app = spawn(APP_BINARY, [], {
    env: { ...process.env, HOME: FAKE_HOME, TAURI_WEBDRIVER_PORT: String(PORT) },
    stdio: ["ignore", "ignore", "pipe"],
  });
  let stderr = "";
  app.stderr.on("data", (chunk) => { stderr += chunk; });
  const deadline = Date.now() + 60_000;
  let lastError;
  while (Date.now() < deadline) {
    if (app.exitCode !== null) throw new Error(`app exited ${app.exitCode}: ${stderr.slice(-2000)}`);
    try {
      const browser = await remote({ hostname: "127.0.0.1", port: PORT, capabilities: {}, logLevel: "silent", connectionRetryCount: 0 });
      return { app, browser };
    } catch (e) {
      lastError = e;
      await new Promise((r) => setTimeout(r, 500));
    }
  }
  app.kill();
  throw new Error(`no WebDriver session on port ${PORT}: ${lastError?.message}`);
}

export async function stopApp({ app, browser }) {
  try { await browser?.deleteSession(); } catch { /* app may already be gone */ }
  app.kill("SIGTERM");
  await new Promise((r) => setTimeout(r, 500));
  if (app.exitCode === null) app.kill("SIGKILL");
}
