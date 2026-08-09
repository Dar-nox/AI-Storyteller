import { join } from 'node:path'

/**
 * Every path in a story derives from its folder. Nothing is global, and no path
 * helper ever takes the library root — that asymmetry is deliberate: it makes it
 * hard to accidentally point a provider at the whole library instead of one story.
 */

export const STORY_DIR = '.storyteller'

export const storyPaths = (root: string) => ({
  root,
  meta: join(root, STORY_DIR, 'story.json'),
  db: join(root, STORY_DIR, 'story.db'),
  guides: join(root, '.claude', 'skills'),
  agentsMd: join(root, 'AGENTS.md'),
  world: join(root, 'world'),
  worldIndex: join(root, 'world', 'INDEX.md'),
  instructions: join(root, 'meta', 'instructions.md'),
  pinned: join(root, 'meta', 'pinned.md'),
  currentState: join(root, 'state', 'current-state.md'),
  arcSummary: join(root, 'state', 'arc-summary.md'),
  chapters: join(root, 'chapters'),
})

export type StoryPaths = ReturnType<typeof storyPaths>

/** Folder-safe, human-readable, and stable enough to appear in a git branch name. */
export function slugify(input: string, fallback = 'untitled'): string {
  const slug = input
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60)
  return slug || fallback
}

export function chapterFilename(index: number, title: string): string {
  return `${String(index).padStart(4, '0')}-${slugify(title, 'chapter')}.md`
}
