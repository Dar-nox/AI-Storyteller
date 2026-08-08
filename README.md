# AI Storyteller

A desk for long-form collaborative fiction.

Most AI story tools are a chat window, which loses on three fronts: the world
you establish up front decays out of context, "continue" is a manual ritual with
no structure, and revising an earlier prompt either isn't possible or
contaminates the thread you were happy with.

This is built around those three problems.

**An Obsidian vault per story.** Characters, locations, rules, and timeline are
real Markdown files with frontmatter and `[[wikilinks]]`, in a folder you can
open in Obsidian. The AI retrieves from it on demand instead of carrying it all
in context, so a story's token cost stays roughly flat as it grows.

**A branch tree, not a transcript.** Undo, retry, and edit-a-past-prompt each
fork cleanly — and the *world files* fork with the conversation, so a fact
written down one branch doesn't survive a switch to another.

**Swappable AI.** Claude Code, Codex, or Antigravity, assignable per role and
per turn, with automatic failover when a usage window runs out. A story is never
blocked on one vendor's limits.

**A library.** Many stories side by side, each a self-contained folder. No story
can read or be influenced by another.

---

## Status

Early. The scaffold runs; the engine is being built. See `docs/` for the design.

## Requirements

- Node 22+
- At least one AI CLI installed and authenticated — [Claude
  Code](https://claude.com/claude-code) or Codex

## Getting started

```bash
npm install
npm run dev
```

## Documentation

- [`docs/architecture.md`](docs/architecture.md) — process boundary, provider
  layer, prompt assembly
- [`docs/design-system.md`](docs/design-system.md) — the Bindery visual system
- [`docs/story-engine.md`](docs/story-engine.md) — vault layout, node tree,
  branching
