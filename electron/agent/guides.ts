import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

/**
 * Delivering the runtime guides.
 *
 * The guide TEXT is authored once, provider-neutrally, in /story-guides. Only
 * the delivery mechanism differs per backend, which is what keeps prose rules
 * identical no matter who is writing:
 *
 *   claude  → <vault>/.claude/skills/<name>/SKILL.md, loaded natively
 *   codex   → <vault>/AGENTS.md, discovered from the working root
 *   others  → inlined into the prompt by the adapter
 */

export type GuideName = 'narration' | 'worldbuilding' | 'archivist'

/**
 * Deliberately does not import `electron` — this module is exercised by tests
 * that run outside an Electron process, and a static import would break them.
 * Packaged builds put story-guides in resources; dev and tests find it by
 * walking up from this file.
 */
function guidesDir(): string {
  const packaged = process.resourcesPath ? join(process.resourcesPath, 'story-guides') : ''
  if (packaged && existsSync(packaged)) return packaged

  let dir = dirname(fileHint())
  for (let depth = 0; depth < 6; depth++) {
    const candidate = join(dir, 'story-guides')
    if (existsSync(candidate)) return candidate
    const parent = dirname(dir)
    if (parent === dir) break
    dir = parent
  }

  return join(process.cwd(), 'story-guides')
}

function fileHint(): string {
  // __dirname in the CJS main bundle; import.meta.url under the test runner.
  if (typeof __dirname === 'string') return join(__dirname, 'x')
  return join(process.cwd(), 'x')
}

export function readGuide(name: GuideName): string {
  const file = join(guidesDir(), `${name}.md`)
  if (!existsSync(file)) return ''
  // Strip the frontmatter — it's metadata for the skill loader, not instruction.
  return readFileSync(file, 'utf8').replace(/^---\n[\s\S]*?\n---\n/, '').trim()
}

/**
 * Install guides into a vault. Called at story creation and whenever the guide
 * set changes, so an existing story picks up improvements without migration.
 */
export function installGuides(vaultRoot: string, names: GuideName[]): void {
  const skills = join(vaultRoot, '.claude', 'skills')

  for (const name of names) {
    const source = join(guidesDir(), `${name}.md`)
    if (!existsSync(source)) continue
    const dir = join(skills, name)
    mkdirSync(dir, { recursive: true })
    copyFileSync(source, join(dir, 'SKILL.md'))
  }

  // Codex and Antigravity read a single instruction file from the working root.
  const combined = names
    .map((n) => readGuide(n))
    .filter(Boolean)
    .join('\n\n---\n\n')

  writeFileSync(
    join(vaultRoot, 'AGENTS.md'),
    `# Story instructions\n\n${combined}\n`,
  )
}
