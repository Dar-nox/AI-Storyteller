import { useEffect, useMemo, useRef, useState } from 'react'
import type { Chunk } from '@shared/chunk'
import type { NoticePayload, StorySnapshot, TurnView } from '@shared/ipc'
import { api } from '../lib/api'
import './Reader.css'

/**
 * The reading surface.
 *
 * The prose column is the only bright thing on screen. Tool activity goes to the
 * margin strip, never inline — a narrator that appears to be rummaging through
 * files breaks the fiction as badly as a stray "Certainly!".
 */

interface Props {
  snapshot: StorySnapshot
  onSnapshot: (s: StorySnapshot) => void
  onLeave: () => void
  /** The opening chosen in the wizard — fires once, so Start Story writes chapter one. */
  autoPrompt?: string | null
  onAutoPromptConsumed?: () => void
  /** Back into the wizard — skipping setup shouldn't be a dead end. */
  onBuildWorld: () => void
}

const CHIPS = [
  { label: 'Continue', prompt: 'Continue.' },
  { label: 'Time skip', prompt: 'Skip forward in time, then continue the story.' },
  { label: 'Dialogue', prompt: 'Continue, with the scene carried mostly by dialogue.' },
  { label: 'Close the scene', prompt: 'Bring this scene to a close and settle somewhere new.' },
]

export function Reader({
  snapshot,
  onSnapshot,
  onLeave,
  autoPrompt,
  onAutoPromptConsumed,
  onBuildWorld,
}: Props) {
  const [prompt, setPrompt] = useState('')
  const [authorsNote, setAuthorsNote] = useState('')
  const [streaming, setStreaming] = useState(false)
  const [live, setLive] = useState('')
  const [tools, setTools] = useState<string[]>([])
  const [notice, setNotice] = useState<NoticePayload | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [usage, setUsage] = useState<{ input: number; output: number; cached: number } | null>(null)
  const [panel, setPanel] = useState<'branches' | 'instructions' | null>(null)
  const [editing, setEditing] = useState<{ id: string; text: string } | null>(null)

  const endRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const offChunk = api.onChunk((chunk: Chunk) => {
      if (chunk.type === 'text') setLive((t) => t + chunk.text)
      else if (chunk.type === 'tool') setTools((t) => [...t.slice(-6), chunk.summary])
      else if (chunk.type === 'usage')
        setUsage({ input: chunk.input, output: chunk.output, cached: chunk.cached })
      else if (chunk.type === 'error') setError(chunk.message)
    })
    const offNotice = api.onNotice(setNotice)
    return () => {
      offChunk()
      offNotice()
    }
  }, [])

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' })
  }, [live, snapshot.turns.length])

  // "Start the story" hands the chosen opening straight to the first turn.
  const fired = useRef(false)
  useEffect(() => {
    if (!autoPrompt || fired.current) return
    fired.current = true
    onAutoPromptConsumed?.()
    void run(autoPrompt)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoPrompt])

  /**
   * Each chapter paired with the prompt that produced it — retry reruns that
   * prompt, editing replaces it. Both fork; neither overwrites.
   */
  const chapters = useMemo(() => {
    const out: { prose: TurnView; prompt: TurnView | null }[] = []
    snapshot.turns.forEach((turn, i) => {
      if (turn.role !== 'assistant') return
      const prev = i > 0 ? snapshot.turns[i - 1] : undefined
      out.push({ prose: turn, prompt: prev?.role === 'user' ? prev : null })
    })
    return out
  }, [snapshot.turns])

  /** Any operation that streams a chapter: generate, retry, edit-and-rewrite. */
  async function withStream(fn: () => Promise<StorySnapshot>) {
    if (streaming) return
    setStreaming(true)
    setLive('')
    setTools([])
    setError(null)
    try {
      onSnapshot(await fn())
      setLive('')
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setStreaming(false)
    }
  }

  async function run(text: string) {
    await withStream(() =>
      api.generate({
        prompt: text,
        ...(authorsNote.trim() ? { authorsNote: authorsNote.trim() } : {}),
      }),
    )
    setPrompt('')
  }

  async function act(fn: () => Promise<StorySnapshot>) {
    try {
      onSnapshot(await fn())
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    }
  }

  return (
    <div className="reader">
      <aside className="rail rail--left">
        <button type="button" className="rail__back" onClick={onLeave}>
          ← Shelf
        </button>
        <p className="eyebrow">{snapshot.title}</p>
        <ol className="toc">
          {chapters.map(({ prose, prompt }, i) => (
            <li key={prose.id} className="toc__item">
              <span className="toc__num tabular">{String(i + 1).padStart(2, '0')}</span>
              <span className="toc__text">{firstWords(prose.content)}</span>
              <span className="toc__acts">
                <button
                  type="button"
                  disabled={streaming}
                  title="Rewrite this chapter from the same prompt, as an alternative"
                  onClick={() => void withStream(() => api.retry(prose.id))}
                >
                  retry
                </button>
                {prompt && (
                  <button
                    type="button"
                    disabled={streaming}
                    title="Change what was asked here and rewrite from this point"
                    onClick={() => setEditing({ id: prompt.id, text: prompt.content })}
                  >
                    edit
                  </button>
                )}
              </span>
            </li>
          ))}
        </ol>
      </aside>

      <main className="page">
        {chapters.length === 0 && !live && (
          <div className="page__opening">
            <hr className="rule-gilt" />
            <p className="eyebrow">Unwritten</p>
            <h2 className="page__opening-title">Nothing has happened yet.</h2>
            <p className="page__opening-lede">
              Describe the opening below, or press Continue and let the story find its own way in.
            </p>
          </div>
        )}

        {chapters.map(({ prose }, i) => (
          <article key={prose.id} className="chapter">
            <header className="chapter__head">
              <hr className="rule-gilt" />
              <p className="eyebrow">Chapter {i + 1}</p>
            </header>
            <Prose text={prose.content} dropCap={i === 0} />
            {prose.provider && (
              <p className="chapter__mark">
                {prose.provider}
                {prose.model ? ` · ${prose.model}` : ''}
                {prose.siblingCount > 0 ? ` · ${prose.siblingCount + 1} versions` : ''}
              </p>
            )}
          </article>
        ))}

        {live && (
          <article className="chapter chapter--live">
            <header className="chapter__head">
              <hr className="rule-gilt" />
              <p className="eyebrow">Writing…</p>
            </header>
            <Prose text={live} dropCap={chapters.length === 0} />
          </article>
        )}

        <div ref={endRef} />
      </main>

      <aside className="rail rail--right">
        <div className="rail__tabs">
          <button
            type="button"
            aria-pressed={panel === 'branches'}
            onClick={() => setPanel(panel === 'branches' ? null : 'branches')}
          >
            Gatherings
          </button>
          <button
            type="button"
            aria-pressed={panel === 'instructions'}
            onClick={() => setPanel(panel === 'instructions' ? null : 'instructions')}
          >
            Style
          </button>
        </div>

        {panel === 'branches' && (
          <ul className="branches">
            {snapshot.branches.map((b) => (
              <li key={b.id}>
                <button
                  type="button"
                  className="branches__item"
                  aria-current={b.isCurrent}
                  onClick={() => void act(() => api.switchBranch(b.id))}
                >
                  <span>{b.name}</span>
                  <span className="tabular">{Math.floor(b.turnCount / 2)}</span>
                </button>
              </li>
            ))}
          </ul>
        )}

        {panel === 'instructions' && <Instructions snapshot={snapshot} onSnapshot={onSnapshot} />}

        {tools.length > 0 && (
          <div className="margin-strip">
            <p className="eyebrow">Consulted</p>
            <ul>
              {tools.map((t, i) => (
                <li key={`${t}-${i}`}>{t}</li>
              ))}
            </ul>
          </div>
        )}

        <div className="rail__foot">
          {usage && (
            <p className="meter tabular" title="Last chapter. Cached tokens are billed at a fraction of the rest.">
              <span>{usage.input.toLocaleString()} in</span>
              <span>{usage.output.toLocaleString()} out</span>
              <span className={usage.cached > 0 ? 'meter__cached' : undefined}>
                {usage.cached.toLocaleString()} cached
              </span>
            </p>
          )}
          <p className="eyebrow">{snapshot.noteCount} notes in the codex</p>
          <button type="button" className="rail__back" onClick={onBuildWorld}>
            {snapshot.noteCount === 0 ? 'Build the world →' : 'Rebuild the world →'}
          </button>
          <button type="button" className="rail__back" onClick={() => void api.revealStory()}>
            Open story folder →
          </button>
        </div>
      </aside>

      {editing && (
        <div className="editing" role="dialog" aria-label="Edit prompt">
          <div className="editing__box">
            <p className="eyebrow">Change what was asked here</p>
            <p className="editing__hint">
              Everything after this point is rewritten on a new branch. The version you have now
              stays put and you can switch back to it from Gatherings.
            </p>
            <textarea
              className="panel__box"
              rows={4}
              value={editing.text}
              autoFocus
              onChange={(e) => setEditing({ ...editing, text: e.target.value })}
            />
            <div className="editing__actions">
              <button type="button" className="btn" onClick={() => setEditing(null)}>
                Cancel
              </button>
              <button
                type="button"
                className="btn btn--gilt"
                disabled={editing.text.trim().length < 3}
                onClick={() => {
                  const { id, text } = editing
                  setEditing(null)
                  void withStream(() => api.editPrompt(id, text.trim()))
                }}
              >
                Rewrite from here
              </button>
            </div>
          </div>
        </div>
      )}

      <footer className="desk">
        {notice && (
          <button type="button" className="desk__notice" onClick={() => setNotice(null)}>
            {notice.message}
          </button>
        )}
        {error && <p className="desk__error">{error}</p>}

        <div className="desk__chips">
          {CHIPS.map((c) => (
            <button
              key={c.label}
              type="button"
              className="chip"
              disabled={streaming}
              onClick={() => void run(c.prompt)}
            >
              {c.label}
            </button>
          ))}
          <input
            className="desk__note"
            value={authorsNote}
            placeholder="Author's note — this chapter only"
            onChange={(e) => setAuthorsNote(e.target.value)}
          />
        </div>

        <form
          className="desk__row"
          onSubmit={(e) => {
            e.preventDefault()
            void run(prompt.trim() || 'Continue.')
          }}
        >
          <input
            className="desk__input"
            value={prompt}
            placeholder="What happens next? Leave blank to simply continue."
            onChange={(e) => setPrompt(e.target.value)}
            disabled={streaming}
          />
          <button
            type="button"
            className="btn"
            onClick={() => void act(() => api.undo())}
            disabled={streaming || chapters.length === 0}
          >
            Undo
          </button>
          {streaming ? (
            <button type="button" className="btn" onClick={() => void api.stop()}>
              Stop
            </button>
          ) : (
            <button type="submit" className="btn btn--gilt">
              Continue
            </button>
          )}
        </form>
      </footer>
    </div>
  )
}

function Instructions({ snapshot, onSnapshot }: { snapshot: StorySnapshot; onSnapshot: (s: StorySnapshot) => void }) {
  const [text, setText] = useState(snapshot.instructions)
  const [saved, setSaved] = useState(false)

  return (
    <div className="instructions">
      <p className="instructions__hint">
        How this story should be written. Every backend reads this, so it is what keeps the voice
        steady when one hands over to another.
      </p>
      <textarea
        className="instructions__box"
        value={text}
        rows={14}
        onChange={(e) => {
          setText(e.target.value)
          setSaved(false)
        }}
      />
      <button
        type="button"
        className="btn"
        onClick={() => {
          void api.setInstructions(text).then((s) => {
            onSnapshot(s)
            setSaved(true)
          })
        }}
      >
        {saved ? 'Saved' : 'Save'}
      </button>
    </div>
  )
}

/** Renders **bold** and *italic* only — story prose, not arbitrary Markdown. */
function Prose({ text, dropCap }: { text: string; dropCap?: boolean }) {
  const paragraphs = text.split(/\n{2,}/).filter((p) => p.trim())
  return (
    <div className={`prose${dropCap ? ' prose--dropcap' : ''}`}>
      {paragraphs.map((p, i) => (
        <p key={i} dangerouslySetInnerHTML={{ __html: inline(p) }} />
      ))}
    </div>
  )
}

function inline(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/(^|[^*])\*([^*]+)\*/g, '$1<em>$2</em>')
    .replace(/\n/g, '<br />')
}

function firstWords(text: string, n = 7): string {
  return text.replace(/[*_#>]/g, '').trim().split(/\s+/).slice(0, n).join(' ')
}
