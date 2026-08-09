import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import type { EffortLevel, ProviderId, ThinkingMode } from '../../shared/chunk'

/**
 * App-level settings, stored once in userData rather than per story.
 *
 * Which model writes and how hard it thinks is a preference about how you like
 * to work, not a property of a particular story — so changing it applies
 * everywhere rather than needing to be set again per book.
 */

export type RoleName = 'narrator' | 'archivist' | 'compactor'

export interface RoleConfig {
  /** 'auto' walks the failover order; a specific id pins this role to one backend. */
  provider: ProviderId | 'auto'
  /** Empty means the CLI's own default. */
  model: string
  effort: EffortLevel | 'default'
  thinking: ThinkingMode | 'default'
}

export interface Settings {
  roles: Record<RoleName, RoleConfig>
  providerOrder: ProviderId[]
  features: {
    /** Update the codex after each turn. */
    archivist: boolean
    /** Fold older chapters into an arc summary. */
    compaction: boolean
    compactionThreshold: number
    /** Inject notes whose trigger keywords appear in recent prose. */
    lorebook: boolean
    /** Flag contradictions against the vault after a turn. */
    continuity: boolean
  }
  /** How many recent chapters are quoted in full. */
  chapterWindow: number
}

/**
 * Roles differ on purpose. The narrator is the one whose quality you actually
 * read, so it defaults to real effort; the archivist and compactor are
 * bookkeeping and default low, because spending Opus-grade reasoning on
 * "append a line to a character note" is how a usage window disappears.
 */
export const DEFAULT_SETTINGS: Settings = {
  roles: {
    narrator: { provider: 'auto', model: '', effort: 'default', thinking: 'default' },
    archivist: { provider: 'auto', model: '', effort: 'low', thinking: 'default' },
    compactor: { provider: 'auto', model: '', effort: 'low', thinking: 'default' },
  },
  providerOrder: ['claude', 'codex', 'antigravity'],
  features: {
    archivist: true,
    compaction: true,
    compactionThreshold: 12,
    lorebook: true,
    continuity: false,
  },
  chapterWindow: 4,
}

let cache: Settings | null = null
let settingsPath = ''

export function initSettings(path: string): void {
  settingsPath = path
  cache = null
}

function merge(base: Settings, patch: Partial<Settings>): Settings {
  return {
    ...base,
    ...patch,
    roles: { ...base.roles, ...(patch.roles ?? {}) },
    features: { ...base.features, ...(patch.features ?? {}) },
  }
}

export function getSettings(): Settings {
  if (cache) return cache
  if (settingsPath && existsSync(settingsPath)) {
    try {
      const raw = JSON.parse(readFileSync(settingsPath, 'utf8')) as Partial<Settings>
      // Merged rather than replaced, so a settings file written by an older
      // build never leaves a new field undefined at runtime.
      cache = merge(DEFAULT_SETTINGS, raw)
      return cache
    } catch {
      // A corrupt settings file should not stop the app opening.
    }
  }
  cache = DEFAULT_SETTINGS
  return cache
}

export function saveSettings(patch: Partial<Settings>): Settings {
  const next = merge(getSettings(), patch)
  cache = next
  if (settingsPath) {
    mkdirSync(dirname(settingsPath), { recursive: true })
    writeFileSync(settingsPath, `${JSON.stringify(next, null, 2)}\n`)
  }
  return next
}

/** Turns a role's config into the request fields the provider layer understands. */
export function roleOptions(role: RoleName): {
  model?: string
  effort?: EffortLevel
  thinking?: ThinkingMode
} {
  const cfg = getSettings().roles[role]
  return {
    ...(cfg.model.trim() ? { model: cfg.model.trim() } : {}),
    ...(cfg.effort !== 'default' ? { effort: cfg.effort } : {}),
    ...(cfg.thinking !== 'default' ? { thinking: cfg.thinking } : {}),
  }
}

/** Failover order for a role: pinned provider first, or the global order. */
export function roleOrder(role: RoleName): ProviderId[] {
  const s = getSettings()
  const pinned = s.roles[role].provider
  if (pinned === 'auto') return s.providerOrder
  return [pinned, ...s.providerOrder.filter((p) => p !== pinned)]
}
