import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { slugify, storyPaths } from './paths'
import { StoryContext, type StoryMeta } from './storyContext'

/**
 * The library: a directory of story folders and nothing else.
 *
 * It deliberately holds no config, no shared database, and no AGENTS.md /
 * CLAUDE.md. Codex and Antigravity discover instruction files by walking UP the
 * directory tree, so a config file here would be inherited by every story at
 * once — the sneakiest of the isolation leaks, and the reason `auditLibraryRoot`
 * exists below.
 */

export interface LibraryEntry {
  root: string
  meta: StoryMeta
  chapterCount: number
}

const CONFIG_FILENAMES = ['AGENTS.md', 'CLAUDE.md', 'GEMINI.md', '.cursorrules']

export function ensureLibrary(root: string): string {
  mkdirSync(root, { recursive: true })
  return root
}

export function isStoryFolder(dir: string): boolean {
  return existsSync(storyPaths(dir).meta) && existsSync(storyPaths(dir).db)
}

export function listStories(libraryRoot: string): LibraryEntry[] {
  if (!existsSync(libraryRoot)) return []

  const entries: LibraryEntry[] = []
  for (const name of readdirSync(libraryRoot)) {
    const dir = join(libraryRoot, name)
    if (!statSync(dir).isDirectory() || !isStoryFolder(dir)) continue

    try {
      const meta = JSON.parse(readFileSync(storyPaths(dir).meta, 'utf8')) as StoryMeta
      const chaptersDir = storyPaths(dir).chapters
      const chapterCount = existsSync(chaptersDir)
        ? readdirSync(chaptersDir).filter((f) => f.endsWith('.md')).length
        : 0
      entries.push({ root: dir, meta, chapterCount })
    } catch {
      // A half-written or hand-edited story folder shouldn't take down the shelf.
    }
  }

  return entries.sort((a, b) => b.meta.updatedAt.localeCompare(a.meta.updatedAt))
}

export async function createStory(libraryRoot: string, title: string): Promise<StoryContext> {
  ensureLibrary(libraryRoot)

  const base = slugify(title, 'story')
  let dir = join(libraryRoot, base)
  let n = 2
  while (existsSync(dir)) {
    dir = join(libraryRoot, `${base}-${n}`)
    n += 1
  }

  mkdirSync(dir, { recursive: true })
  return StoryContext.create(dir, title)
}

export function deleteStory(root: string): void {
  if (!isStoryFolder(root)) throw new Error(`Refusing to delete a non-story folder: ${root}`)
  rmSync(root, { recursive: true, force: true })
}

/**
 * Warn if an instruction file sits above a story, where every story would
 * silently inherit it. Checked at startup; surfaced in Settings rather than
 * thrown, because the fix is the reader's to make.
 */
export function auditLibraryRoot(libraryRoot: string): string[] {
  const problems: string[] = []

  let dir = libraryRoot
  for (let depth = 0; depth < 6; depth++) {
    for (const file of CONFIG_FILENAMES) {
      const candidate = join(dir, file)
      if (existsSync(candidate)) {
        problems.push(
          `${candidate} sits above your stories. Codex and Antigravity read instruction files from parent directories, so every story would inherit it.`,
        )
      }
    }
    const parent = join(dir, '..')
    if (parent === dir) break
    dir = parent
  }

  return problems
}
