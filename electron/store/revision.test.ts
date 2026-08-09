import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createStory } from './library'
import type { StoryContext } from './storyContext'

/**
 * Retry and edit-a-past-prompt, at the tree level.
 *
 * Retry was broken in a way that typechecked fine: forking landed the head on
 * the existing prompt, and the caller then added ANOTHER prompt, leaving two
 * user turns in a row and silently changing what the narrator had been asked.
 * These tests pin the shapes so that cannot come back.
 */

let library: string
let ctx: StoryContext | null = null

beforeEach(() => {
  library = mkdtempSync(join(tmpdir(), 'storyteller-rev-'))
})

afterEach(() => {
  ctx?.dispose()
  ctx = null
  rmSync(library, { recursive: true, force: true })
})

/** The shape of a branch: 'u' for a prompt, 'a' for prose. */
function shape(c: StoryContext): string {
  return c
    .contextPath()
    .map((n) => (n.role === 'user' ? 'u' : 'a'))
    .join('')
}

describe('retry', () => {
  it('forks onto the existing prompt without duplicating it', async () => {
    ctx = await createStory(library, 'Retry Shape')
    ctx.addPrompt('Begin.')
    await ctx.addProse('The first version.')
    ctx.addPrompt('Describe the road.')
    const first = await ctx.addProse('The road was straight and grey.')

    expect(shape(ctx)).toBe('uaua')

    // Retry forks just before the chapter; the head is the prompt that made it.
    await ctx.forkAt(first.id, 'Retry')
    const head = ctx.currentBranch().headNodeId
    const headNode = head ? ctx.tree.get(head) : undefined

    expect(headNode?.role).toBe('user')
    expect(headNode?.content).toBe('Describe the road.')
    expect(shape(ctx)).toBe('uau')

    // Rewriting must NOT add a second prompt.
    await ctx.addProse('The road wound between black pines.')
    expect(shape(ctx)).toBe('uaua')

    // Both versions survive as alternatives.
    expect(ctx.tree.siblings(first.id)).toHaveLength(1)
    expect(ctx.tree.get(first.id)?.content).toContain('straight and grey')
  })
})

describe('edit a past prompt', () => {
  it('forks above the prompt so the new one replaces it', async () => {
    ctx = await createStory(library, 'Edit Shape')
    const firstPrompt = ctx.addPrompt('Begin.')
    await ctx.addProse('She opened the shop.')
    ctx.addPrompt('A dragon attacks.')
    await ctx.addProse('The roof came apart.')

    const original = ctx.currentBranch()
    expect(shape(ctx)).toBe('uaua')

    // Editing the FIRST prompt rewinds to before it — nothing above remains.
    await ctx.forkAt(firstPrompt.id, 'Edit')
    expect(shape(ctx)).toBe('')
    expect(ctx.currentBranch().headNodeId).toBeNull()

    ctx.addPrompt('Begin somewhere colder.')
    await ctx.addProse('Snow had got into the doorway.')

    const text = ctx.contextPath().map((n) => n.content).join('\n')
    expect(text).toContain('Snow had got into the doorway')
    expect(text).not.toContain('dragon')
    expect(text).not.toContain('roof came apart')

    // The original survives untouched.
    await ctx.switchBranch(original.id)
    expect(shape(ctx)).toBe('uaua')
    expect(ctx.contextPath().map((n) => n.content).join('\n')).toContain('roof came apart')
  })
})
