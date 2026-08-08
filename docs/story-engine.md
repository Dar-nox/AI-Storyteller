# Story engine

How a story is stored, how branching works, and the invariants that keep
branches and stories from bleeding into each other.

## A story is a folder

```
<library-root>/<story>/
  .git/                    branch state (hidden from Obsidian)
  .storyteller/
    story.json             title, cloth colour, provider prefs
    story.db               this story's node tree — per-story, not shared
  .claude/skills/          runtime guides, delivered per provider
  AGENTS.md
  world/
    INDEX.md               one line + path per note; always in context
    rules/ characters/ locations/ factions/ timeline.md
  meta/
    instructions.md        the reader's style preferences
    pinned.md              never-forget facts, always injected
  state/
    current-state.md       rolling: scene, present cast, time, place
    arc-summary.md         compacted older chapters
  chapters/0001-<slug>.md
```

Self-contained by design: copy the folder and you've copied the story, its
world, and its full history. Backup, sync, sharing, and import are all "move the
folder."

Every note carries frontmatter — `type`, `aliases`, `tags`, `triggers` (keyword
lorebook), and a one-line `summary` that `INDEX.md` is generated from.

## Retrieval

Only `INDEX.md`, `pinned.md`, `current-state.md`, `arc-summary.md`, and the last
K chapters are ever loaded wholesale. Everything else is fetched on demand — by
the agent's own file tools where it has them, by keyword trigger everywhere.

`INDEX.md` is regenerated from frontmatter whenever a note changes, so it cannot
drift from reality. **Token cost stays roughly flat as a story grows.** If
context size climbs with chapter count, something is being loaded wholesale that
shouldn't be.

## The node tree

```sql
-- inside <story>/.storyteller/story.db
nodes(id, parent_id, role, content, provider, model, created_at, meta_json)
branches(id, name, head_node_id, git_branch)
```

No `story_id` column, because there is no shared table — a query in one story's
database cannot return another story's rows.

**Our tree is the only source of truth for conversation.** We store no provider
session IDs. Context for a turn is rebuilt by walking `parent_id` from head to
root, every time.

> Earlier designs used the Claude Agent SDK's `resume` / `resumeSessionAt` /
> `forkSession`. Those are Claude-only, so branching would break the moment you
> switched to Codex. Rebuilding costs nothing: prompt caching is a prefix match
> on content, not a session feature.

| Action | Effect |
|---|---|
| Continue | New child of head |
| Undo | Move head to `parent_id` — nothing is deleted |
| Retry | New sibling under the same parent, same prompt |
| Edit past prompt | New child under that prompt's **parent** → new branch |

**Branch isolation is structural.** A sibling is unreachable from another
sibling's path because the walk only ever goes up. Don't replace this with
filtering — the moment isolation depends on a `WHERE` clause it becomes a bug
waiting to happen.

## Two layers must fork

The conversation is one. The **world files** are the other, and this is the trap
most tools fall into: if branch A wrote "Frieren dies" into a character note and
you branch back to before that, the file still says she's dead.

So: **one git branch per app branch.** Each accepted turn is a commit; switching
branches is `git checkout`. Free per-turn diffs, real undo of world state, and
provider-independent.

## StoryContext

One object owns everything for an open story: database handle, git repo, vault
path, caches. Nothing is global. Opening constructs one; closing disposes it.
Only one is active per window.

This is what makes cross-story bleed structurally impossible rather than
something to remember. See `docs/architecture.md` for the full leak-vector table
— the load-bearing one is that a provider's `cwd` is **always** the story vault,
never the library root.

## Tests that must not be deleted

Both live alongside the store and are the regression net for everything above:

- **Branch isolation** — A → B → C, edit B to B′. C unreachable from B′; A→B→C
  intact; `git log` on B′'s branch has no commit from C; a world fact written
  during C is absent from the vault on B′'s branch.
- **Story isolation** — two stories with deliberately colliding content. No fact
  from B appears in A; A's file tools never return a path outside A's folder;
  each `story.db` holds only its own nodes; switching disposes the previous
  `StoryContext`.
