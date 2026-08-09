import { mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync, existsSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import matter from 'gray-matter'
import { chapterFilename, storyPaths, type StoryPaths } from './paths'
import type { StoryNode } from './tree'

/**
 * The Obsidian-format vault: the story's world as plain Markdown you can open in
 * Obsidian directly.
 *
 * Two different things live here, with different owners:
 *
 *   world/, meta/, state/  — written by the AI, files are the source of truth,
 *                            branch-forked by git.
 *   chapters/              — a projection of the node tree, rewritten whenever a
 *                            branch is materialised. Never edit these expecting
 *                            the change to stick; the tree is the truth for prose.
 */

export interface NoteSummary {
  path: string
  type: string
  summary: string
  triggers: string[]
}

export function scaffoldVault(root: string): StoryPaths {
  const p = storyPaths(root)

  for (const dir of [
    join(root, '.storyteller'),
    join(root, 'world', 'rules'),
    join(root, 'world', 'characters'),
    join(root, 'world', 'locations'),
    join(root, 'world', 'factions'),
    join(root, 'meta'),
    join(root, 'state'),
    join(root, 'chapters'),
  ]) {
    mkdirSync(dir, { recursive: true })
  }

  // .storyteller/ is per-STORY state, not per-branch state: the node tree holds
  // every branch at once, and the title shouldn't change when you switch
  // branches. Versioning it would swap the tree out from under us on checkout,
  // and its constantly-updated timestamps would block checkout as dirty files.
  // Generated provider guides are excluded for the same reason — they're
  // derived, not authored.
  writeFileSync(
    join(root, '.gitignore'),
    ['.storyteller/', '.claude/', 'AGENTS.md', 'GEMINI.md', ''].join('\n'),
  )

  if (!existsSync(p.instructions)) {
    writeFileSync(
      p.instructions,
      `# Style instructions\n\nHow this story should be written. Edited by you, read by every provider.\n`,
    )
  }
  if (!existsSync(p.pinned)) {
    writeFileSync(p.pinned, `# Pinned facts\n\nAlways in context. Keep this short.\n`)
  }
  if (!existsSync(p.currentState)) {
    writeFileSync(
      p.currentState,
      `# Current state\n\n- **Scene:** not started\n- **Present:** —\n- **Time:** —\n- **Place:** —\n`,
    )
  }
  if (!existsSync(p.arcSummary)) {
    writeFileSync(p.arcSummary, `# Arc summary\n\nEarlier chapters, compacted. Empty until the story grows.\n`)
  }
  // No timeline.md is seeded. An empty note would sit in world/INDEX.md — which
  // is always in context — costing tokens on every turn and saying nothing. The
  // worldbuilder creates one if the world actually has a history worth knowing.

  writeIndex(root)
  return p
}

/** Every .md under world/, excluding INDEX.md itself. */
function worldNotes(root: string): string[] {
  const base = join(root, 'world')
  if (!existsSync(base)) return []
  const out: string[] = []

  const walk = (dir: string) => {
    for (const entry of readdirSync(dir)) {
      const full = join(dir, entry)
      if (statSync(full).isDirectory()) walk(full)
      else if (entry.endsWith('.md') && entry !== 'INDEX.md') out.push(full)
    }
  }
  walk(base)
  return out.sort()
}

export function readNotes(root: string): NoteSummary[] {
  return worldNotes(root).map((file) => {
    const parsed = matter(readFileSync(file, 'utf8'))
    const data = parsed.data as Record<string, unknown>
    const rel = relative(root, file).split(sep).join('/')
    const firstLine = parsed.content.split('\n').find((l) => l.trim() && !l.startsWith('#'))
    return {
      path: rel,
      type: typeof data['type'] === 'string' ? data['type'] : 'note',
      summary:
        typeof data['summary'] === 'string' && data['summary'].trim()
          ? data['summary'].trim()
          : (firstLine?.trim().slice(0, 160) ?? ''),
      triggers: Array.isArray(data['triggers']) ? data['triggers'].map(String) : [],
    }
  })
}

/**
 * Regenerate world/INDEX.md from note frontmatter.
 *
 * This file is the only part of the world that is always in context, so it has
 * to stay small and it must never drift from reality — which is why it is
 * generated rather than maintained. One line per note: enough for the AI to
 * decide what to open, not enough to cost real tokens.
 */
export function writeIndex(root: string): NoteSummary[] {
  const notes = readNotes(root)
  const byType = new Map<string, NoteSummary[]>()
  for (const note of notes) {
    const list = byType.get(note.type) ?? []
    list.push(note)
    byType.set(note.type, list)
  }

  const lines = [
    '# World index',
    '',
    '_Generated from note frontmatter. Do not edit — edits are overwritten._',
    '',
    'Open a note with your file tools when it is relevant. Do not ask for files that are not listed here.',
    '',
  ]

  for (const type of [...byType.keys()].sort()) {
    lines.push(`## ${type}`, '')
    for (const note of byType.get(type)!) {
      lines.push(`- \`${note.path}\` — ${note.summary || '(no summary)'}`)
    }
    lines.push('')
  }

  if (notes.length === 0) lines.push('_No world notes yet._', '')

  writeFileSync(join(root, 'world', 'INDEX.md'), lines.join('\n'))
  return notes
}

/**
 * Notes whose trigger keywords appear in recent prose.
 *
 * Deterministic and free, so it complements rather than replaces the agent's own
 * lookups: the agent may still open anything from INDEX.md, but a character who
 * was just named is guaranteed to be in context.
 */
export function triggeredNotes(root: string, recentText: string): NoteSummary[] {
  const haystack = recentText.toLowerCase()
  return readNotes(root).filter((note) =>
    note.triggers.some((t) => t.trim().length > 2 && haystack.includes(t.toLowerCase())),
  )
}

/**
 * Rewrite chapters/ from a branch's node path.
 *
 * Called after a branch switch. Chapters are a projection, so the directory is
 * cleared first — otherwise a longer previous branch would leave orphan chapters
 * behind, which is precisely the cross-branch bleed we're preventing.
 */
export function materialiseChapters(root: string, path: StoryNode[]): string[] {
  const dir = join(root, 'chapters')
  mkdirSync(dir, { recursive: true })
  for (const entry of readdirSync(dir)) {
    if (entry.endsWith('.md')) rmSync(join(dir, entry))
  }

  const written: string[] = []
  let index = 0

  for (let i = 0; i < path.length; i++) {
    const node = path[i]!
    if (node.role !== 'assistant') continue
    index += 1

    const prompt = i > 0 && path[i - 1]!.role === 'user' ? path[i - 1]!.content : ''
    const title = typeof node.meta['title'] === 'string' ? node.meta['title'] : deriveTitle(node.content)
    const file = chapterFilename(index, title)

    const frontmatter = [
      '---',
      `chapter: ${index}`,
      `title: ${JSON.stringify(title)}`,
      `prompt: ${JSON.stringify(prompt.slice(0, 200))}`,
      node.provider ? `provider: ${node.provider}` : null,
      node.model ? `model: ${node.model}` : null,
      `written: ${node.createdAt}`,
      '---',
      '',
    ]
      .filter((l) => l !== null)
      .join('\n')

    writeFileSync(join(dir, file), `${frontmatter}${node.content.trim()}\n`)
    written.push(file)
  }

  return written
}

function deriveTitle(content: string): string {
  const firstSentence = content
    .replace(/[*_>#]/g, '')
    .split(/(?<=[.!?])\s/)[0]
    ?.trim()
  if (!firstSentence) return 'untitled'
  return firstSentence.split(/\s+/).slice(0, 6).join(' ')
}
