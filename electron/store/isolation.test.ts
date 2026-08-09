import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createStory, listStories } from './library'
import type { StoryContext } from './storyContext'

/**
 * The two invariants the whole app rests on. If either of these ever fails,
 * stop and fix it before shipping anything else — a story that quietly absorbs
 * another branch's canon, or another story's, is worse than a crash because the
 * reader won't notice until the plot contradicts itself.
 *
 * Do not delete these tests.
 */

let library: string
const open: StoryContext[] = []

beforeEach(() => {
  library = mkdtempSync(join(tmpdir(), 'storyteller-lib-'))
})

afterEach(() => {
  for (const ctx of open.splice(0)) ctx.dispose()
  rmSync(library, { recursive: true, force: true })
})

async function newStory(title: string): Promise<StoryContext> {
  const ctx = await createStory(library, title)
  open.push(ctx)
  return ctx
}

/** One full turn: a prompt, some prose, and a world fact the archivist wrote. */
async function writeTurn(ctx: StoryContext, prompt: string, prose: string, worldFact?: string) {
  ctx.addPrompt(prompt)
  if (worldFact) {
    writeFileSync(
      join(ctx.paths.world, 'characters', 'frieren.md'),
      `---\ntype: character\nsummary: ${worldFact}\ntriggers: [Frieren]\n---\n\n# Frieren\n\n${worldFact}\n`,
    )
  }
  return ctx.addProse(prose, { provider: 'claude', title: prompt.slice(0, 30) })
}

describe('branch isolation', () => {
  it('keeps an edited branch free of the original continuation', async () => {
    const ctx = await newStory('Frieren Sequel')

    // A → B → C, with C establishing a fact in the world files.
    await writeTurn(ctx, 'Open in the magic shop.', 'The shop smelled of vellum and old rain.')
    const b = await writeTurn(ctx, 'She buys a grimoire.', 'She paid without haggling.')
    await writeTurn(ctx, 'A dragon attacks.', 'The roof came apart.', 'Frieren died defending the shop.')

    const original = ctx.currentBranch()
    const originalPath = ctx.contextPath().map((n) => n.content)
    expect(originalPath).toHaveLength(6)

    // Edit B's prompt: fork at B, then write a different continuation.
    const bPromptId = ctx.tree.get(b.id)!.parentId!
    await ctx.forkAt(bPromptId, 'She refuses')
    await writeTurn(ctx, 'She refuses to buy anything.', 'She left the grimoire on the counter.')

    const edited = ctx.currentBranch()
    expect(edited.id).not.toBe(original.id)

    // 1. C is unreachable from the edited branch.
    const editedPath = ctx.contextPath().map((n) => n.content)
    expect(editedPath.join('\n')).not.toContain('The roof came apart')
    expect(editedPath.join('\n')).not.toContain('A dragon attacks')
    expect(editedPath.join('\n')).toContain('She left the grimoire on the counter')

    // 2. A world fact written on the original branch is gone here.
    const frierenNote = join(ctx.paths.world, 'characters', 'frieren.md')
    if (existsSync(frierenNote)) {
      expect(readFileSync(frierenNote, 'utf8')).not.toContain('died defending the shop')
    }

    // 3. Chapters are re-projected — no orphan from the longer branch.
    const chapters = readdirSync(ctx.paths.chapters).filter((f) => f.endsWith('.md'))
    expect(chapters).toHaveLength(2)
    expect(chapters.join()).not.toContain('dragon')

    // 4. The original branch is intact and still switchable-to.
    await ctx.switchBranch(original.id)
    expect(ctx.contextPath().map((n) => n.content)).toEqual(originalPath)
    expect(readFileSync(frierenNote, 'utf8')).toContain('died defending the shop')
    expect(readdirSync(ctx.paths.chapters).filter((f) => f.endsWith('.md'))).toHaveLength(3)
  })

  it('undo steps back without destroying the node', async () => {
    const ctx = await newStory('Undo Test')
    await writeTurn(ctx, 'Begin.', 'The first light came early.')
    const second = await writeTurn(ctx, 'Continue.', 'By noon the road was dust.')

    const before = ctx.tree.countNodes()
    await ctx.undo()

    expect(ctx.tree.countNodes()).toBe(before) // nothing deleted
    expect(ctx.contextPath().map((n) => n.content)).not.toContain('By noon the road was dust.')
    expect(ctx.tree.get(second.id)).toBeDefined() // still recoverable
  })

  it('retry produces a sibling, not a replacement', async () => {
    const ctx = await newStory('Retry Test')
    await writeTurn(ctx, 'Begin.', 'The first light came early.')
    const first = await writeTurn(ctx, 'Describe the road.', 'The road was straight and grey.')

    await ctx.forkAt(first.id, 'Retry')
    await ctx.addProse('The road wound between black pines.', { provider: 'codex' })

    const siblings = ctx.tree.siblings(first.id)
    expect(siblings).toHaveLength(1)
    expect(siblings[0]!.content).toContain('black pines')
    // Both alternatives survive; neither overwrote the other.
    expect(ctx.tree.get(first.id)!.content).toContain('straight and grey')
  })
})

describe('story isolation', () => {
  it('keeps two stories with colliding content completely separate', async () => {
    // Same character name, contradictory facts — the worst case for bleed.
    const a = await newStory('Story A')
    const b = await newStory('Story B')

    await writeTurn(a, 'Begin.', 'Frieren opened the shop at dawn.', 'Frieren is a shopkeeper in Story A.')
    await writeTurn(b, 'Begin.', 'Frieren burned the shop down.', 'Frieren is an arsonist in Story B.')

    // 1. Separate databases, each holding only its own nodes.
    expect(a.paths.db).not.toBe(b.paths.db)
    expect(a.tree.countNodes()).toBe(2)
    expect(b.tree.countNodes()).toBe(2)
    expect(a.contextPath().map((n) => n.content).join()).not.toContain('burned the shop')
    expect(b.contextPath().map((n) => n.content).join()).not.toContain('opened the shop')

    // 2. Separate vaults — A's world does not know B's version of the character.
    const aNote = readFileSync(join(a.paths.world, 'characters', 'frieren.md'), 'utf8')
    const bNote = readFileSync(join(b.paths.world, 'characters', 'frieren.md'), 'utf8')
    expect(aNote).toContain('shopkeeper')
    expect(aNote).not.toContain('arsonist')
    expect(bNote).toContain('arsonist')
    expect(bNote).not.toContain('shopkeeper')

    // 3. A story's root never contains another story.
    expect(a.paths.root.startsWith(b.paths.root)).toBe(false)
    expect(b.paths.root.startsWith(a.paths.root)).toBe(false)

    // 4. Each is its own git repo, which also halts the parent-config walk.
    expect(existsSync(join(a.paths.root, '.git'))).toBe(true)
    expect(existsSync(join(b.paths.root, '.git'))).toBe(true)

    // 5. Both appear in the library.
    expect(listStories(library).map((e) => e.meta.title).sort()).toEqual(['Story A', 'Story B'])
  })

  it('disposing a story closes its database', async () => {
    const ctx = await newStory('Disposable')
    expect(ctx.tree.isOpen).toBe(true)

    ctx.dispose()

    expect(ctx.isDisposed).toBe(true)
    expect(ctx.tree.isOpen).toBe(false)
    expect(() => ctx.currentBranch()).toThrow(/disposed/i)
  })

  it('never versions per-story state, so a branch switch cannot swap the tree', async () => {
    const ctx = await newStory('Ignore Check')
    const ignore = readFileSync(join(ctx.paths.root, '.gitignore'), 'utf8')
    // The tree holds every branch at once; versioning it would swap it out on
    // checkout, and its mutating timestamps would block checkout as dirty.
    expect(ignore).toContain('.storyteller/')
  })
})
