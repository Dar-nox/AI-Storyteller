# AI-Storyteller

Local Electron app for long-form collaborative fiction: Obsidian-format story
vaults, a real branch tree, swappable AI backends.

**This file is gitignored.** Authoritative docs are tracked in `/docs` — read
those, and put any lasting guidance there rather than here.

- [`docs/architecture.md`](docs/architecture.md) — process boundary, provider
  layer, prompt assembly, roles, environment gotchas
- [`docs/design-system.md`](docs/design-system.md) — Bindery palette, theming
  rules, type, motion
- [`docs/story-engine.md`](docs/story-engine.md) — vault layout, node tree,
  branching, StoryContext

## The three invariants

Never break these. Each is easy to break silently.

1. **Provider neutrality** — no backend-specific type escapes
   `electron/providers/`. Nothing above that layer branches on which AI ran.
2. **Story isolation** — a provider's `cwd` is *always* the story vault, never
   the library root. Per-story database, no shared table.
3. **Branch isolation** — context is a walk from head to root. Never reintroduce
   filtering as the mechanism.

## House rules

- The renderer never imports a provider SDK, a DB driver, or `node:fs`. It goes
  through `window.storyteller` only.
- Use design tokens; never hardcode a colour. Gilt is spent once per view.
- Run `npm run dev`, not `electron-vite` directly — the wrapper strips
  `ELECTRON_RUN_AS_NODE`, which VS Code sets and which stops the window opening.
- Don't add an `electron-rebuild` step; `better-sqlite3` v13 uses N-API prebuilds.
- Commit messages carry no AI attribution trailer.
