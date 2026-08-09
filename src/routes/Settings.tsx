import { useEffect, useState } from 'react'
import type { EffortLevel, ProviderId, ThinkingMode } from '@shared/chunk'
import { api, type ProviderStatus, type RoleName, type Settings as S } from '../lib/api'
import './Settings.css'

/**
 * Which model writes, how hard it thinks, and which of the background jobs run.
 *
 * Roles are separated because they have genuinely different economics: the
 * narrator's output is the thing you read, while the archivist and compactor
 * are bookkeeping. Spending top-tier reasoning on "append a line to a character
 * note" is how a usage window disappears before the story gets anywhere.
 */

const ROLES: { id: RoleName; label: string; hint: string }[] = [
  { id: 'narrator', label: 'Narrator', hint: 'Writes the chapters. The one you actually read.' },
  { id: 'archivist', label: 'Archivist', hint: 'Updates the codex after each chapter.' },
  { id: 'compactor', label: 'Compactor', hint: 'Folds older chapters into the summary.' },
]

const EFFORTS: (EffortLevel | 'default')[] = ['default', 'low', 'medium', 'high', 'xhigh', 'max']
const THINKING: (ThinkingMode | 'default')[] = ['default', 'adaptive', 'disabled']

export function Settings({ onClose }: { onClose: () => void }) {
  const [settings, setSettings] = useState<S | null>(null)
  const [providers, setProviders] = useState<ProviderStatus[]>([])

  useEffect(() => {
    void (async () => {
      const [s, p] = await Promise.all([api.getSettings(), api.providers()])
      setSettings(s)
      setProviders(p)
    })()
  }, [])

  function patch(next: Partial<S>) {
    if (!settings) return
    const merged = { ...settings, ...next }
    setSettings(merged)
    void api.setSettings(next)
  }

  function patchRole(role: RoleName, next: Partial<S['roles'][RoleName]>) {
    if (!settings) return
    patch({ roles: { ...settings.roles, [role]: { ...settings.roles[role], ...next } } })
  }

  if (!settings) {
    return (
      <div className="settings">
        <p className="panel__lede">Reading settings…</p>
      </div>
    )
  }

  const f = settings.features

  return (
    <div className="settings">
      <header className="settings__head">
        <div>
          <p className="eyebrow">Settings</p>
          <h2 className="settings__title">How the story gets written</h2>
        </div>
        <button type="button" className="btn" onClick={onClose}>
          Done
        </button>
      </header>

      <section className="settings__section">
        <h3 className="settings__h3">Roles</h3>
        <p className="settings__hint">
          Leave the model blank to use each CLI&apos;s own default. Effort and thinking apply where
          the backend supports them and are ignored where it doesn&apos;t.
        </p>

        {ROLES.map((role) => {
          const cfg = settings.roles[role.id]
          return (
            <div key={role.id} className="role">
              <div className="role__head">
                <span className="role__name">{role.label}</span>
                <span className="role__hint">{role.hint}</span>
              </div>

              <div className="role__grid">
                <label>
                  <span className="eyebrow">Backend</span>
                  <select
                    value={cfg.provider}
                    onChange={(e) => patchRole(role.id, { provider: e.target.value as ProviderId | 'auto' })}
                  >
                    <option value="auto">Auto (with failover)</option>
                    {providers.map((p) => (
                      <option key={p.id} value={p.id} disabled={!p.available}>
                        {p.displayName}
                        {p.available ? '' : ' — not installed'}
                      </option>
                    ))}
                  </select>
                </label>

                <label>
                  <span className="eyebrow">Model</span>
                  <input
                    value={cfg.model}
                    placeholder="CLI default"
                    onChange={(e) => patchRole(role.id, { model: e.target.value })}
                  />
                </label>

                <label>
                  <span className="eyebrow">Effort</span>
                  <select
                    value={cfg.effort}
                    onChange={(e) => patchRole(role.id, { effort: e.target.value as EffortLevel | 'default' })}
                  >
                    {EFFORTS.map((v) => (
                      <option key={v} value={v}>
                        {v}
                      </option>
                    ))}
                  </select>
                </label>

                <label>
                  <span className="eyebrow">Thinking</span>
                  <select
                    value={cfg.thinking}
                    onChange={(e) =>
                      patchRole(role.id, { thinking: e.target.value as ThinkingMode | 'default' })
                    }
                  >
                    {THINKING.map((v) => (
                      <option key={v} value={v}>
                        {v}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
            </div>
          )
        })}
      </section>

      <section className="settings__section">
        <h3 className="settings__h3">Background work</h3>

        <Toggle
          label="Update the codex after each chapter"
          hint="Keeps character and location notes current. Off means the world stops learning."
          value={f.archivist}
          onChange={(v) => patch({ features: { ...f, archivist: v } })}
        />
        <Toggle
          label="Fold older chapters into a summary"
          hint="What keeps a long story affordable. Off means context grows until it stops fitting."
          value={f.compaction}
          onChange={(v) => patch({ features: { ...f, compaction: v } })}
        />
        <Toggle
          label="Inject notes by keyword"
          hint="A character named in recent prose is guaranteed to be in context."
          value={f.lorebook}
          onChange={(v) => patch({ features: { ...f, lorebook: v } })}
        />
        <Toggle
          label="Check continuity"
          hint="Flags contradictions with the codex. Costs an extra call per chapter."
          value={f.continuity}
          onChange={(v) => patch({ features: { ...f, continuity: v } })}
        />
      </section>

      <section className="settings__section">
        <h3 className="settings__h3">Context</h3>
        <div className="numbers">
          <label>
            <span className="eyebrow">Chapters quoted in full</span>
            <input
              type="number"
              min={1}
              max={20}
              value={settings.chapterWindow}
              onChange={(e) => patch({ chapterWindow: clamp(e.target.value, 1, 20, 4) })}
            />
            <span className="numbers__hint">
              More context means better continuity and a bigger bill each turn.
            </span>
          </label>

          <label>
            <span className="eyebrow">Fold in after</span>
            <input
              type="number"
              min={4}
              max={100}
              value={f.compactionThreshold}
              onChange={(e) =>
                patch({ features: { ...f, compactionThreshold: clamp(e.target.value, 4, 100, 12) } })
              }
            />
            <span className="numbers__hint">Chapters, before older ones are summarised.</span>
          </label>
        </div>
      </section>
    </div>
  )
}

function Toggle({
  label,
  hint,
  value,
  onChange,
}: {
  label: string
  hint: string
  value: boolean
  onChange: (v: boolean) => void
}) {
  return (
    <button type="button" className="toggle-row" aria-pressed={value} onClick={() => onChange(!value)}>
      <span className={`switch${value ? ' switch--on' : ''}`} aria-hidden="true" />
      <span className="toggle-row__text">
        <span className="toggle-row__label">{label}</span>
        <span className="toggle-row__hint">{hint}</span>
      </span>
    </button>
  )
}

function clamp(raw: string, min: number, max: number, fallback: number): number {
  const n = Number.parseInt(raw, 10)
  if (Number.isNaN(n)) return fallback
  return Math.min(max, Math.max(min, n))
}
