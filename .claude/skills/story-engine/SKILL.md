---
name: story-engine
description: Vault layout, the node tree, branching, and StoryContext. Use when touching electron/store, anything under .storyteller, branch or undo/retry/edit behaviour, or the isolation tests.
---

Read [`docs/story-engine.md`](../../../docs/story-engine.md) before changing the store.

Load-bearing points:

- **A story is a self-contained folder**, including its own `story.db`. There is
  no shared table and no `story_id` column — don't introduce one.
- **The node tree is the only source of truth for conversation.** We store no
  provider session IDs; context is rebuilt by walking `parent_id` to the root
  every turn. Never reintroduce `resume`/`forkSession` as the branching
  mechanism — it's Claude-only and breaks the moment another provider is used.
- **Branch isolation is structural**, not a `WHERE` clause. If you find yourself
  filtering siblings out, the design has gone wrong.
- **Two layers fork**: the conversation *and* the world files. One git branch per
  app branch, one commit per accepted turn. Forgetting the second layer is the
  classic bug — a fact written on one branch survives a switch to another.
- **`StoryContext` owns everything** for an open story and is disposed on close.
  A provider's `cwd` is always the story vault, never the library root.
- **Do not delete the branch-isolation and story-isolation tests.** They are the
  regression net for all of the above.
