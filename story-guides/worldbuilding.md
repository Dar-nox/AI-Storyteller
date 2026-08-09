---
name: worldbuilding
description: How to build and extend the story vault. Used at setup and by the archivist.
---

The vault is an Obsidian folder the reader can open directly. Write real
Markdown notes, not a data dump.

## Layout

```
world/rules/       magic systems, physics, economics, hard constraints
world/characters/  one note per character
world/locations/   one note per place
world/factions/    orders, guilds, houses, nations
world/timeline.md  chronology
```

## Every note starts with frontmatter

```yaml
---
type: character            # character | location | faction | rule | timeline
aliases: [Frieren, the Slayer]
tags: [mage, elf, party]
triggers: [Frieren, elven mage]
summary: Elven mage, ~1000 years old; emotionally distant, collects spells obsessively.
---
```

- **`summary` is the most important field.** It is the single line that appears
  in `world/INDEX.md`, which is the only part of the world always in context. It
  must convey what matters in under about 20 words.
- **`triggers`** are keywords that pull this note into context when they appear
  in recent prose. Use names and distinctive phrases, not common words.
- Link between notes with `[[wikilinks]]` so the Obsidian graph is useful.

## Sizing

- **Keep each note under ~400 words.** Many small notes beat a few large ones:
  retrieval is per-file, so a bloated note costs tokens every time it's opened.
- Split rather than append. A character with a long history gets a separate
  note for the arc, linked from the main one.
- Write only what would change how a scene is written. Trivia costs tokens on
  every read and buys nothing.

## Character notes specifically

Include a short **Voice** section with one or two lines of sample dialogue. This
does more for prose quality than any amount of biography, and it survives a
switch between AI providers where tone otherwise drifts.

## Do not

- Do not edit `world/INDEX.md` — it is generated from frontmatter and your edits
  will be overwritten.
- Do not write chapters into `world/`. Prose lives in `chapters/`, and those are
  generated too.
- Do not invent contradictions with existing notes. Read before you write.
