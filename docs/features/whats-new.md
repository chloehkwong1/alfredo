---
title: What's new — recent Alfredo releases
keywords: [whats new, changelog, release notes, updates, new features, latest]
ui_path: N/A — full notes at github.com/chloehkwong1/alfredo/releases
---

Recent highlights. Full notes:
https://github.com/chloehkwong1/alfredo/releases.

**v0.27.0 — 2026-12-08**
- **Detected dev servers** — Alfredo now finds dev servers running in
  a worktree that it did not start, shows them with the ones it did,
  and can stop them. Marking a worktree Done or deleting it stops its
  servers. Interactive shells, tmux, npm agents and MCP servers are
  left alone — see [Detected dev servers](detected-dev-servers.md).
- **Orchestrations in the sidebar** — worktrees that belong to one
  orchestration share a coloured mark, the orchestrator gets a tag,
  and hovering the mark shows the plan as a map. See
  [Orchestrations](orchestrations.md).
- **Sessions Alfredo did not start** — a Claude Code session you
  started in your own terminal shows on the worktree it works in, as
  "Running outside Alfredo".
- **Approval outdated** — an approval counts only when it is on the
  PR's latest commit. After a new push, the sidebar shows "Approval
  outdated" and the merge banner explains why there is no merge button.
- Worktree discovery no longer deletes a worktree when a folder
  listing comes back short, and auto-delete keeps archived worktrees
  that still hold unsaved work.
- A session no longer stays "Thinking" when a setup script links its
  Claude settings file to a folder that doesn't exist yet.
- Text no longer renders tiny and spaced after you connect a monitor
  with a different scale.
- Lower CPU use: installed apps are detected once per window focus,
  not once per sidebar row.

**v0.26.0 — 2026-11-03**
- **Agent tabs get your shell's environment** — Claude, Codex and
  Gemini tabs now receive every variable your login shell exports,
  so an API key or `NODE_OPTIONS` set in `.zshrc` reaches the agent
  even when Alfredo opens from the Dock. Restart Alfredo after you
  edit your rc files.
- **Codex launch settings** — with Codex as your default agent,
  Settings → Agent shows its own Skip permission checks switch and
  Additional flags, and Repository Settings → General takes per-repo
  Codex launch flags. Skip permissions is stored per provider:
  turning it on for Claude never turns it on for Codex.
- Restored tabs no longer freeze after a restart or an update. A tab
  whose previous Claude left mouse tracking on couldn't scroll or
  select text until you reopened it.
- A terminal you switch back to scrolls again. Before, the wheel
  moved the scrollbar but not the text until new output arrived.
- A closed or hibernated tab can no longer keep your Mac awake.
- Scripts and tools that create worktrees can ask Alfredo to start
  Claude in the new worktree — see "Starting an agent automatically"
  in External worktrees.

**v0.25.0 — 2026-10-15**
- **Select several worktrees at once** — hover a row for a checkbox,
  or ⌘-click and ⇧-click to build a selection within a column. A
  selection bar offers Move (with Undo), Archive with a counted
  confirmation, Pin, Unpin and Mark read / unread. Dragging a
  selected row carries the whole selection as a deck.
- **Merge from the PR banner** — an approved, green PR shows a merge
  button using your repo's allowed methods, with a confirmation.
  Approved drafts get a one-press "Mark ready & merge"; plain drafts
  get "Mark ready for review".
- **Dev servers warm up** — after Start server, Alfredo waits for the
  port to listen and sends a throwaway request so the app (and a
  suspended Neon database) wake before your first real page load.
- **Lighter in the background** — every poll slows right down while
  the window is unfocused and catches up the moment you come back,
  cutting GitHub API and CPU use when Alfredo isn't in front.
- **Faster with many worktrees** — sidebar rows no longer re-render
  on every update, and terminal output takes a cheaper path into
  the window.
- A reused worktree directory name no longer inherits a dead card's
  column, which could hide a fresh worktree in Done and start its
  auto-archive clock.
- A stranded busy session no longer keeps your Mac awake for the
  app's lifetime, and Alfredo no longer adopts a worktree while git
  is still checking it out.
- Various fixes: rebase-conflict toasts on archived worktrees, the
  merge banner missing when GitHub capitalises the review decision,
  a render loop on the Delete dialog, and a double GitHub poll on
  focus regain.

**v0.24.0 — 2026-09-22**
- **A real composer for PR reviews** — review summaries, diff-gutter
  comments and thread replies all get a toolbar with GIF and emoji
  pickers, plus suggestion blocks that reviewers can apply in one
  click. On your own PRs the composer switches to comment-only,
  since GitHub won't let you approve your own work.
- **Wide PR overview in focus mode** — hit ⌘⇧E on the PR tab and the
  Changes panel opens a reading layout: PR hero up top, changed
  files grouped into Implementation and Tests, and a Reviewed
  checkbox per file that mirrors GitHub's native Viewed state in
  both directions.
- **Terminal appearance settings** — a new Terminal tab in Settings
  with colour scheme (Alfredo's original palette or Ghostty's
  default dark), font family, size, line height, letter spacing and
  cursor style. ⌘+ / ⌘− / ⌘0 adjust font size while a terminal has
  focus.
- **Idle Claude tabs hibernate** — a tab that's been hidden and idle
  past the threshold stops its process and releases its terminal,
  freeing a few hundred MB each. Opening it resumes the same
  conversation. Settings → Agent → Memory; 0 = never.
- **Better Codex support** — Codex lifecycle hooks mean status
  tracking now matches Claude Code, tabs follow the conversation
  name (`/rename`), and merging into `.codex/hooks.json` leaves your
  own handlers alone.
- **The dock badge now counts agent attention only.** Stack trouble
  — a rebase conflict, a branch behind its parent, a pending push —
  no longer adds to the number; the stack chip's amber "!" and the
  stack map are its surfaces. Routine drift was otherwise pinning a
  permanent badge.
- **One stack position everywhere** — native and local stack chips no
  longer disagree about a branch's position in its chain.
- Review requests land in **Needs Review** even while the PR is still
  a draft, and re-requesting a review un-archives its worktree
  instead of leaving the request invisible.
- Fixed a sidebar crash when dragging worktrees between columns.
- "Open in editor" and "Open in terminal" no longer leave zombie
  processes behind.

**v0.23.0 — 2026-09-03**
- **Review PRs from inside Alfredo** — submit a review (approve/
  request changes/comment), draft comments straight from the diff,
  reply to threads, and resolve them — without leaving the app.
- **Focus mode for the Changes panel** (⌘⇧E) — widen the diff and
  hide the sidebar while you review.
- **Agent settings simplified** — Model, Effort, Permission mode and
  Output style are gone from Alfredo's Agent tab; set them once
  inside Claude (`/model`, `/permissions`, `/config`) and every
  worktree picks them up. Skip permission checks and Additional
  flags still live in Alfredo, since Claude has no equivalent.
- PR description links (e.g. "Open on GitHub") now open correctly.
