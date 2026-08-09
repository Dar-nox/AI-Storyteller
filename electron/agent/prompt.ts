import { existsSync, readFileSync } from 'node:fs'
import type { EffortLevel, GenerateRequest, Msg, ThinkingMode } from '../../shared/chunk'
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
  effort?: EffortLevel
  thinking?: ThinkingMode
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
    ...(opts.effort ? { effort: opts.effort } : {}),
    ...(opts.thinking ? { thinking: opts.thinking } : {}),
  }
}

/**
 * Setup: turn a seed into a vault.
 *
 * `existingFiction` matters more than it looks. For an established world the job
 * is recall and organisation, and the model's knowledge will be uneven for niche
 * works — so the prompt asks it to mark uncertainty rather than invent, and the
 * wizard's review step is where the reader fixes it.
 */
export function buildWorldbuilderRequest(
  ctx: StoryContext,
  seed: string,
  opts: { existingFiction?: boolean; model?: string } = {},
): GenerateRequest {
  const kind = opts.existingFiction
    ? [
        'This is an EXISTING fictional world. Record it accurately from what you know.',
        'Where you are unsure, say so in the note rather than inventing detail — the reader will correct it before the story starts.',
        'Do not invent major characters or rules that the source does not have.',
      ].join(' ')
    : [
        'This is an ORIGINAL world. Invent it.',
        'Make deliberate, specific choices rather than generic fantasy defaults; a world with one strange, coherent idea beats one with ten vague ones.',
      ].join(' ')

  return {
    system: [
      'You are building the reference vault for a new story. You are not writing the story itself — write no prose, no chapters, no opening scene.',
      kind,
      readGuide('worldbuilding'),
    ].join('\n\n'),
    guides: [],
    messages: [
      {
        role: 'user',
        content: [
          section('seed', seed),
          [
            'Create the vault now, using your file tools.',
            '',
            'Aim for roughly: 2–4 notes in world/rules/, 3–6 in world/characters/, 2–4 in world/locations/, and any factions that matter.',
            'Fill in world/timeline.md if the world has a history worth knowing.',
            'Every note needs complete frontmatter, especially a one-line `summary` and useful `triggers`.',
            'Give each character a short Voice section with a line or two of sample dialogue.',
            '',
            'Do not create or edit world/INDEX.md, anything in chapters/, or anything in state/.',
            'When the vault is complete, stop. Do not summarise what you did.',
          ].join('\n'),
        ]
          .filter(Boolean)
          .join('\n\n'),
      },
    ],
    vaultPath: ctx.paths.root,
    readOnly: false,
    ...(opts.model ? { model: opts.model } : {}),
  }
}

/** Three candidate openings, so the reader picks rather than re-rolls. */
export function buildOpeningsRequest(ctx: StoryContext, opts: { model?: string } = {}): GenerateRequest {
  const p = ctx.paths
  return {
    system: [
      'You propose opening scenes for a story. You are not writing the story yet.',
      'Output exactly three options and nothing else. Format each as a single line beginning with "- ".',
      'Each option is one sentence describing where and how the story opens — a situation, not a summary of the world.',
      'Make the three genuinely different from each other in tone and starting point.',
    ].join('\n'),
    guides: [],
    messages: [
      {
        role: 'user',
        content: [
          section('world_index', readIfPresent(p.worldIndex)),
          section('style_instructions', readIfPresent(p.instructions)),
          'Propose three openings.',
        ]
          .filter(Boolean)
          .join('\n\n'),
      },
    ],
    vaultPath: p.root,
    readOnly: true,
    ...(opts.model ? { model: opts.model } : {}),
  }
}

/**
 * Fold older chapters into state/arc-summary.md.
 *
 * This is what keeps a long story affordable: without it, either context grows
 * without bound or the early plot silently falls out of memory. The summary
 * replaces those chapters in context, so it has to carry the causal spine, not
 * read like a blurb.
 */
export function buildCompactorRequest(
  ctx: StoryContext,
  chapters: string[],
  opts: { model?: string } = {},
): GenerateRequest {
  const p = ctx.paths
  return {
    system: [
      'You maintain the running summary of a story that is too long to quote in full.',
      'Your summary REPLACES these chapters in the writing context, so anything you omit is effectively forgotten.',
      '',
      'Keep: causal chain of events, decisions and their consequences, changes in relationships, promises and threats not yet paid off, injuries and losses that persist, and where everyone ended up.',
      'Drop: atmosphere, description, individual lines of dialogue, and anything already recorded in the world notes.',
      '',
      'Write compact prose in chronological order, past tense. No headings, no bullet points, no preamble.',
    ].join('\n'),
    guides: [],
    messages: [
      {
        role: 'user',
        content: [
          section('existing_summary', readIfPresent(p.arcSummary)),
          section('chapters_to_fold_in', chapters.join('\n\n---\n\n')),
          'Produce the complete updated summary, covering the existing summary and these chapters together.',
        ]
          .filter(Boolean)
          .join('\n\n'),
      },
    ],
    vaultPath: p.root,
    readOnly: true,
    ...(opts.model ? { model: opts.model } : {}),
  }
}

/** Check the newest chapter against the vault. Reports only real contradictions. */
export function buildContinuityRequest(
  ctx: StoryContext,
  chapter: string,
  opts: { model?: string } = {},
): GenerateRequest {
  const p = ctx.paths
  return {
    system: [
      'You check a newly written chapter against a story bible for contradictions.',
      'Open the world notes you need. Report ONLY direct contradictions of established facts.',
      'Do not report style, pacing, plausibility, or things merely left unexplained.',
      'If there are no contradictions, reply with exactly: OK',
      'Otherwise reply with one line per contradiction: what the chapter says, and what the notes say.',
    ].join('\n'),
    guides: [],
    messages: [
      {
        role: 'user',
        content: [section('world_index', readIfPresent(p.worldIndex)), section('chapter', chapter)]
          .filter(Boolean)
          .join('\n\n'),
      },
    ],
    vaultPath: p.root,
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
