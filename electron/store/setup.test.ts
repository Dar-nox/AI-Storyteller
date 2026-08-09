import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createStory } from './library'
import type { StoryContext } from './storyContext'
import { readNotes } from './vault'

/**
 * A freshly bound story must land in the setup wizard.
 *
 * This regressed once: the scaffold seeded an empty world/timeline.md, so a
 * "does the vault look empty?" check said the story was already built and sent
 * the reader straight to an empty Reader with no way to do worldbuilding.
 * Whether setup has run is now an explicit flag, and this test guards it.
 */

let library: string
let ctx: StoryContext | null = null

beforeEach(() => {
  library = mkdtempSync(join(tmpdir(), 'storyteller-setup-'))
})

afterEach(() => {
  ctx?.dispose()
  ctx = null
  rmSync(library, { recursive: true, force: true })
})

describe('a newly bound story', () => {
  it('is marked as not yet set up', async () => {
    ctx = await createStory(library, 'Fresh Story')
    expect(ctx.meta().setupComplete).toBe(false)
  })

  it('seeds no world notes, so the index costs nothing before worldbuilding', async () => {
    ctx = await createStory(library, 'Fresh Story')
    // world/INDEX.md is always in context; an empty seeded note would be paid
    // for on every single turn while saying nothing.
    expect(readNotes(ctx.paths.root)).toHaveLength(0)
  })

  it('stays set up once the wizard finishes', async () => {
    ctx = await createStory(library, 'Fresh Story')
    ctx.updateMeta({ setupComplete: true })

    // Survives a reopen — the flag lives in story.json, not in renderer state.
    const root = ctx.paths.root
    ctx.dispose()
    const { StoryContext } = await import('./storyContext')
    ctx = StoryContext.open(root)

    expect(ctx.meta().setupComplete).toBe(true)
  })
})
