import { existsSync, readFileSync } from 'node:fs'
import type { GenerateRequest, Msg } from '../../shared/chunk'
import type { StoryContext } from '../store/storyContext'
import { triggeredNotes } from '../store/vault'
import { readGuide } from './guides'

/**
 * Assembling one turn's context.
 *
 * Order is load-bearing. Prompt caching is a prefix match on CONTENT, not a
 * provider session, so everything stable goes first and anything volatile goes
 * last. Put a timestamp or a per-turn id above the line and cache hits silently
 * drop to zero — if `usage.cached` is 0 across consecutive Continues, look here
 * before anywhere else.
 *
 *   system  : narrator role · style instructions · world index · pinned facts
 *   ─────── cache boundary ───────
 *   messages: arc summary · current state · last K chapters · triggered notes
 *             · author's note · the prompt
 */

export interface TurnOptions {
  /** How many recent chapters to quote in full. */
  chapterWindow?: number
  /** Ephemeral steering for this turn only; never persisted to the tree. */
  authorsNote?: string
  /** Keyword-triggered note injection. */
  lorebook?: boolean
  model?: string
}

const DEFAULT_WINDOW = 4

function readIfPresent(path: string): string {
  return existsSync(path) ? readFileSync(path, 'utf8').trim() : ''
}

function section(title: string, body: string): string {
  return body ? `<${title}>\n${body}\n</${title}>` : ''
}

export function buildTurnRequest(
  ctx: StoryContext,
  prompt: string,
  opts: TurnOptions = {},
): GenerateRequest {
  const p = ctx.paths
  const window = opts.chapterWindow ?? DEFAULT_WINDOW

  // ── stable prefix ───────────────────────────────────────────────────
  const system = [
    readGuide('narration'),
    section('style_instructions', readIfPresent(p.instructions)),
    section('world_index', readIfPresent(p.worldIndex)),
    section('pinned_facts', readIfPresent(p.pinned)),
  ]
    .filter(Boolean)
    .join('\n\n')

  // ── volatile tail ───────────────────────────────────────────────────
  const path = ctx.contextPath()
  const proseNodes = path.filter((n) => n.role === 'assistant')
  const recent = proseNodes.slice(-window)
  const recentText = recent.map((n) => n.content).join('\n\n')

  const messages: Msg[] = []

  const preamble = [
    section('arc_summary', readIfPresent(p.arcSummary)),
    section('current_state', readIfPresent(p.currentState)),
  ]
    .filter(Boolean)
    .join('\n\n')
  if (preamble) messages.push({ role: 'user', content: preamble })

  // Recent chapters verbatim, in order, as prior assistant turns.
  for (let i = 0; i < recent.length; i++) {
    const node = recent[i]!
    const idx = path.indexOf(node)
    const promptNode = idx > 0 ? path[idx - 1] : undefined
    if (promptNode?.role === 'user') {
      messages.push({ role: 'user', content: promptNode.content })
    }
    messages.push({ role: 'assistant', content: node.content })
  }

  // Deterministic keyword injection, complementing the agent's own lookups.
  if (opts.lorebook !== false && recentText) {
    const notes = triggeredNotes(p.root, `${recentText}\n${prompt}`)
    if (notes.length > 0) {
      const body = notes.map((n) => `- \`${n.path}\` — ${n.summary}`).join('\n')
      messages.push({
        role: 'user',
        content: section(
          'relevant_notes',
          `These are relevant to what just happened. Open any you need.\n${body}`,
        ),
      })
    }
  }

  if (opts.authorsNote?.trim()) {
    messages.push({
      role: 'user',
      content: section('authors_note', `Applies to this chapter only:\n${opts.authorsNote.trim()}`),
    })
  }

  messages.push({ role: 'user', content: prompt })

  return {
    system,
    guides: [],
    messages,
    vaultPath: p.root,
    // The narrator cannot write. That is what keeps tool chatter out of the
    // prose and stops a failed turn from mutating the vault.
    readOnly: true,
    ...(opts.model ? { model: opts.model } : {}),
  }
}

/** The archivist runs after a turn is accepted, and unlike the narrator it writes. */
export function buildArchivistRequest(
  ctx: StoryContext,
  chapter: string,
  opts: { model?: string } = {},
): GenerateRequest {
  const p = ctx.paths
  return {
    system: readGuide('archivist'),
    guides: [readGuide('worldbuilding')],
    messages: [
      {
        role: 'user',
        content: [
          section('world_index', readIfPresent(p.worldIndex)),
          section('current_state', readIfPresent(p.currentState)),
          section('chapter_just_written', chapter),
          'Update the records now.',
        ]
          .filter(Boolean)
          .join('\n\n'),
      },
    ],
    vaultPath: p.root,
    readOnly: false,
    ...(opts.model ? { model: opts.model } : {}),
  }
}
