---
name: provider-layer
description: The swappable AI backend contract — Chunk stream, registry, failover, adding an adapter. Use when touching electron/providers, shared/chunk.ts, prompt assembly, or anything about Claude vs Codex vs Antigravity.
---

Read [`docs/architecture.md`](../../../docs/architecture.md) before touching providers.

Load-bearing points:

- **`shared/chunk.ts` is the boundary.** Every backend is normalised into the
  same `Chunk` stream. No backend-specific field belongs in it, and nothing
  above `electron/providers/` may branch on which provider ran. If one provider
  needs special handling, that handling lives inside its adapter.
- **Adding a backend is one file** implementing `Provider`, plus a registry entry.
- **`cwd` is always the story vault.** Never the library root — that's how one
  story's file tools would find another's.
- **`settingSources: []`** (and per-adapter equivalents) so the host's personal
  global config never leaks into story generation.
- **Prompt prefix order is load-bearing.** Stable content first; anything
  volatile above the line kills caching. If `usage.cached` is zero across
  consecutive turns, look there first.
- **Failover** triggers on `{type:'error', kind:'usage_limit'}`. Partial prose is
  discarded and the turn regenerated cleanly — never stitched across models.
- Verify flags against the real CLI before trusting them; `codex exec` and
  Antigravity's headless mode are the least documented parts of this layer.
