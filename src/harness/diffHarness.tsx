import React from "react";
import ReactDOM from "react-dom/client";
import { ChangesView } from "../components/changes/ChangesView";
import { TooltipProvider } from "../components/ui/Tooltip";
import { setMonacoDiffOverride } from "../services/monaco/renderer";
import { useLayoutStore } from "../stores/layoutStore";
import { usePrStore } from "../stores/prStore";
import { useWorkspaceStore } from "../stores/workspaceStore";
import type { DiffTarget, Worktree } from "../types";
import { buildScenario, HARNESS_PR_AUTHOR, HARNESS_WORKTREE_ID, SCENARIO_NAMES } from "./fixtures";
import type { ScenarioName } from "./fixtures";
import { installMockBackend } from "./mockBackend";
import type { RecordedInvoke } from "./mockBackend";
import "../styles/globals.css";

/**
 * Dev-only page (`/diff-harness.html`, served by `npm run dev`) that mounts
 * the real `ChangesView` on fixture data in a plain browser, with the Tauri
 * backend mocked. Nothing in the app imports this folder, so it stays out of
 * the production bundle.
 *
 * URL params, all optional:
 *   scenario=single|commit|large|translations|shapes   (default single)
 *   target=file|commit|all    one focused file, one commit, or every file
 *                             (default: commit for `commit`, all for `shapes`, else file)
 *   file=<path>               the focused file for target=file (default: the first)
 *   renderer=monaco|legacy    (default: the app's own default)
 *   mode=inline|side-by-side  (default: the app config's default)
 *   theme=<data-theme id>     (default: warm-dark)
 *   editContext=0|1           Monaco's input mode: 0 hidden textarea, 1 EditContext API
 *                             (default: Monaco's own choice for the browser)
 *   pr=0|1                    give the worktree a PR, so review paths are live: a
 *                             thread then takes a reply and a resolve, and the
 *                             mock backend answers both and sends the comments back
 *   foldedThread=0|1          scenario=single: one more open PR thread, on an unchanged
 *                             line far from every change, which the diff view folds away
 */

type MonacoNamespace = typeof import("monaco-editor");

declare global {
  interface Window {
    __alfredoHarness?: {
      mutateFile: (path: string) => void;
      /**
       * Live Monaco code editors (a diff editor holds two) and text models,
       * and how many workers Monaco has asked for so far, by label. A diff
       * needs the plain editor worker and no other.
       */
      counts: () => { editors: number; models: number; workers: Record<string, number> };
      lastInvokes: RecordedInvoke[];
      /** The app's own stores, as this page holds them. */
      stores: { workspace: typeof useWorkspaceStore; pr: typeof usePrStore };
    };
  }
}

const PANE_ID = "harness-pane";
const TARGETS = ["file", "commit", "all"] as const;
const DIFF_VIEW_MODES = ["inline", "side-by-side"] as const;

const DEFAULT_TARGET: Record<ScenarioName, (typeof TARGETS)[number]> = {
  single: "file",
  commit: "commit",
  large: "file",
  translations: "file",
  shapes: "all",
};

const params = new URLSearchParams(window.location.search);

function choice<T extends string>(name: string, allowed: readonly T[]): T | null {
  const value = params.get(name);
  return allowed.find((option) => option === value) ?? null;
}

function flag(name: string): boolean | undefined {
  const value = params.get(name);
  return value === "1" ? true : value === "0" ? false : undefined;
}

const scenarioName = choice("scenario", SCENARIO_NAMES) ?? "single";
const scenario = buildScenario(scenarioName, { foldedThread: flag("foldedThread") });
const target = choice("target", TARGETS) ?? DEFAULT_TARGET[scenarioName];
const backend = installMockBackend(scenario, (comments) => {
  // What the app's GitHub sync does with the comments of a `github:pr-update`.
  const { prDetail, setPrDetail } = usePrStore.getState();
  setPrDetail(HARNESS_WORKTREE_ID, { ...prDetail[HARNESS_WORKTREE_ID], comments });
});

// The app's own loader brings Monaco in on demand, and `counts()` is how a
// check sees that the legacy renderer never does, so the harness must not
// import it up front. The
// loader announces itself by setting `window.MonacoEnvironment`; pick up the
// same module instance then, for `counts()`, and count the workers Monaco asks
// the loader for from then on.
let monaco: MonacoNamespace | null = null;
let monacoEnvironment = window.MonacoEnvironment;
const workersCreated: Record<string, number> = {};
Object.defineProperty(window, "MonacoEnvironment", {
  configurable: true,
  get: () => monacoEnvironment,
  set: (next: Window["MonacoEnvironment"]) => {
    monacoEnvironment = next && {
      ...next,
      getWorker(moduleId, label) {
        workersCreated[label] = (workersCreated[label] ?? 0) + 1;
        return next.getWorker(moduleId, label);
      },
    };
    void import("monaco-editor").then((loaded) => {
      monaco = loaded;
    });
  },
});

window.__alfredoHarness = {
  mutateFile: backend.mutateFile,
  lastInvokes: backend.lastInvokes,
  counts: () => ({
    editors: monaco?.editor.getEditors().length ?? 0,
    models: monaco?.editor.getModels().length ?? 0,
    workers: { ...workersCreated },
  }),
  stores: { workspace: useWorkspaceStore, pr: usePrStore },
};

const renderer = choice("renderer", ["monaco", "legacy"]);
setMonacoDiffOverride(renderer === "monaco" ? "on" : renderer === "legacy" ? "off" : null);

// The diff view reads this key when it mounts a Monaco editor (`diffSurface.ts`).
const EDIT_CONTEXT_KEY = "alfredo:monaco-edit-context";
const editContext = choice("editContext", ["0", "1"]);
if (editContext) {
  window.localStorage.setItem(EDIT_CONTEXT_KEY, editContext);
} else {
  window.localStorage.removeItem(EDIT_CONTEXT_KEY);
}

const theme = params.get("theme");
if (theme && theme !== "warm-dark") {
  document.documentElement.setAttribute("data-theme", theme);
}

const headCommit = scenario.commits[0].info;
const worktree: Worktree = {
  id: HARNESS_WORKTREE_ID,
  name: "diff-fixtures",
  path: "/harness/worktrees/diff-fixtures",
  repoPath: "/harness/repo",
  branch: "harness/diff-fixtures",
  prStatus: flag("pr")
    ? {
        number: 4821,
        state: "open",
        title: headCommit.message.split("\n")[0],
        url: "https://github.com/example/harness/pull/4821",
        draft: false,
        merged: false,
        branch: "harness/diff-fixtures",
        baseBranch: "main",
        headSha: headCommit.hash,
        author: HARNESS_PR_AUTHOR,
      }
    : null,
  agentStatus: "notRunning",
  column: "inProgress",
  isBranchMode: false,
  additions: null,
  deletions: null,
};

const diffViewMode = choice("mode", DIFF_VIEW_MODES);
useWorkspaceStore.setState({
  worktrees: [worktree],
  annotations: { [HARNESS_WORKTREE_ID]: scenario.annotations },
  changesViewMode: { [HARNESS_WORKTREE_ID]: target === "commit" ? "commits" : "changes" },
  // The fixture threads show with or without a PR; `pr=1` adds reply,
  // resolve and review comments on top.
  showPrComments: { [HARNESS_WORKTREE_ID]: true },
  ...(diffViewMode ? { diffViewMode: { [HARNESS_WORKTREE_ID]: diffViewMode } } : {}),
});
usePrStore.getState().setPrDetail(HARNESS_WORKTREE_ID, {
  reviews: [],
  comments: scenario.prComments,
  mergeable: null,
  reviewDecision: null,
  requestedReviewers: [],
});
// Search shortcuts only answer in the worktree's active pane.
useLayoutStore.getState().setActivePaneId(HARNESS_WORKTREE_ID, PANE_ID);

const DIFF_TARGETS: Record<(typeof TARGETS)[number], DiffTarget | undefined> = {
  file: {
    type: "file",
    filePath: params.get("file") ?? scenario.files[0].path,
    isUncommitted: false,
  },
  commit: { type: "commit", commitHash: headCommit.hash },
  all: undefined,
};

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    <TooltipProvider>
      {/* The same box PaneView gives the diff tab. */}
      <div className="h-full min-h-0 min-w-0 relative overflow-hidden">
        <div className="absolute inset-0 z-10 bg-bg-primary">
          <ChangesView
            worktreeId={HARNESS_WORKTREE_ID}
            paneId={PANE_ID}
            repoPath={worktree.path}
            diffTarget={DIFF_TARGETS[target]}
          />
        </div>
      </div>
    </TooltipProvider>
  </React.StrictMode>,
);
