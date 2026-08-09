# Architecture

A local desktop app for long-form collaborative fiction. Three things make it
different from a chat window: story content lives in an Obsidian-format vault
the AI retrieves from, history is a branch tree rather than a line, and the AI
backend is swappable.

## Process boundary

```
Electron main (Node)                    Renderer (React, sandboxed)
├─ providers/    AI backends            ├─ Library, Reader, Codex,
├─ store/        StoryContext, tree     │  Branches, Settings
├─ agent/        prompt assembly, roles └─ talks only via window.storyteller
└─ IPC bridge ──────────────────────────┘
```

**The renderer never imports a provider SDK, a database driver, or `node:fs`.**
Everything that touches the filesystem, a database, or an AI runs in main and is
reached through the preload bridge (`electron/preload.ts`). This is not
ceremony — providers spawn subprocesses and SQLite is a native module; neither
can exist in a sandboxed renderer.

## The three invariants

Every change must preserve all three. They're the properties that make the app
work, and each is easy to break without noticing.

### 1. Provider neutrality

`shared/chunk.ts` defines a normalised `Chunk` stream. Every backend — Claude
Agent SDK, Codex, Antigravity, raw API — is adapted into it.

**No backend-specific type may escape `electron/providers/`.** Nothing above
that layer may branch on which provider produced a chunk. If you want to add a
field that only one provider can populate, that logic belongs inside the adapter.

Adding a backend is one file implementing `Provider`, plus a registry entry.

Backends are not equally capable, and `ProviderCapabilities` says so in the type
system rather than leaving it as folklore:

| Provider | Invocation | Read-only? | Usage? |
|---|---|---|---|
| `claude` | Agent SDK `query()` | ✅ tool allowlist | ✅ |
| `codex` | `codex exec --json` (JSONL over stdin) | ✅ `-s read-only` | ✅ |
| `antigravity` | `agy --print` (plain text, argument) | ❌ | ❌ |

**Antigravity caveats** (verified against `agy` 1.1.5):

- **Not on PATH.** It installs to `%LOCALAPPDATA%\agy\bin\agy.exe`, so probing
  the bare name reports "not installed" even when it is. Note `antigravity-ide`
  is a *different* binary — the VS Code editor CLI, with no agent mode.
- **No stdin.** `--print` takes the prompt as an argument and Windows caps a
  command line near 32K characters, which a story with several chapters of
  context exceeds. Prompts over 8K are written to
  `<vault>/.storyteller/turn-prompt.md` and the argument points at it.
- **No read-only mode.** Claude has an allowlist and Codex has `-s read-only`;
  `agy` has neither, so a narrator turn here is *asked* not to write rather than
  prevented. **This genuinely weakens the read-only invariant.** Every turn is
  committed to git so an unwanted write is visible and revertable, but treat
  Antigravity narration as less contained than the other two.
- **Effort tops out at `high`**, and its models are its own set (`gemini-3.x`,
  `claude-sonnet-4-6`, …) — run `agy models` to list them.

### 2. Story isolation

Stories must not read or influence each other. Six leak vectors, each closed
structurally rather than by filtering:

| Vector | Closed by |
|---|---|
| Provider working directory | `cwd` is **always** the story vault, never the library root. The single most important rule in the app. |
| Config upward-walk (Codex/Antigravity look for `AGENTS.md` in parent dirs) | Each story is its own git repo, halting the walk. Library root holds no config file. |
| Host global config | `settingSources: []` on the Claude adapter; equivalents per adapter |
| Shared database | Per-story SQLite inside the story folder — no shared table exists |
| Provider sessions | We store none; context is rebuilt from the story's own tree each turn |
| In-memory caches | Owned by `StoryContext`, disposed on close. One active per window. |

### 3. Branch isolation

See `docs/story-engine.md`. Context is reconstructed by walking `parent_id` to
the root, so a sibling branch is unreachable by construction.

## Prompt assembly

Order is load-bearing: stable content first, so prompt caching (a prefix match
on content, not a session feature) keeps hitting.

```
[system] narrator role + hard rules       ┐
[system] meta/instructions.md             ├ stable prefix → cached
[system] world/INDEX.md                   │
[system] meta/pinned.md                   ┘
[user]   state/arc-summary.md
[user]   state/current-state.md
[...]    last K chapters (token-budgeted)
[user]   keyword-triggered lorebook notes
[user]   author's note (this turn only)
[user]   the prompt
```

Anything volatile above the line (a timestamp, a UUID) silently destroys cache
hits. If `cached` in the usage chunk is zero across consecutive turns, look here
first.

## Roles

Generation is split so prose stays clean:

- **Narrator** — read-only file access. Cannot write, so it cannot pollute the
  vault or interleave tool chatter into the story text.
- **Archivist** — runs after a turn is accepted, with write access. Updates
  `state/current-state.md`, appends canon, regenerates `world/INDEX.md`.
- **Compactor** — folds older chapters into `state/arc-summary.md` every N chapters.
- **Continuity** — optional pass flagging contradictions against the vault.

Each role has its own provider and model, set in Settings.

## Environment notes

- **`ELECTRON_RUN_AS_NODE`** — VS Code's extension host exports this, and
  terminals launched from it inherit it. It makes `electron.exe` run as plain
  Node, so the app never opens a window. `scripts/run.mjs` strips it; always go
  through `npm run dev` rather than calling `electron-vite` directly.
- **`better-sqlite3` v13** ships N-API prebuilds, ABI-stable across Node and
  Electron. No `electron-rebuild`, no native toolchain. Don't add a rebuild step.
- **Vite is pinned to `^7`** — `electron-vite` 5 does not support Vite 8 yet.
- **No `"type": "module"`** — a CJS main process avoids ESM friction with native
  modules. The renderer is bundled by Vite and unaffected.

## Commands

| | |
|---|---|
| `npm run dev` | Dev server + Electron window, with HMR |
| `npm run build` | Typecheck, then build all three bundles |
| `npm run typecheck` | Main and renderer configs separately |
| `npm test` | Vitest |
| `npm run dist` | Package via electron-builder |
