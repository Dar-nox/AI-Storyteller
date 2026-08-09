import { useEffect, useState } from 'react'
import type { StoryListEntry, StorySnapshot } from '@shared/ipc'
import { api, type ProviderStatus } from '../lib/api'
import './Library.css'

/**
 * The shelf.
 *
 * Books stand as spines, gilt-stamped, with raised bands — the signature element
 * of the app. Spine lettering runs vertically because that is how it runs on a
 * real shelf; it is the one place the design takes a typographic risk, so
 * everything around it stays quiet.
 */

interface Props {
  onOpen: (snapshot: StorySnapshot) => void
}

const CLOTHS = ['cloth', 'spine'] as const

export function Library({ onOpen }: Props) {
  const [stories, setStories] = useState<StoryListEntry[] | null>(null)
  const [providers, setProviders] = useState<ProviderStatus[]>([])
  const [warnings, setWarnings] = useState<string[]>([])
  const [title, setTitle] = useState('')
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    void (async () => {
      const [list, provs, audit] = await Promise.all([
        api.listStories(),
        api.providers(),
        api.libraryAudit(),
      ])
      setStories(list)
      setProviders(provs)
      setWarnings(audit)
    })()
  }, [])

  async function bind() {
    const name = title.trim()
    if (!name) return
    setBusy('Binding…')
    setError(null)
    try {
      onOpen(await api.createStory(name))
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(null)
    }
  }

  async function open(root: string) {
    setBusy('Opening…')
    setError(null)
    try {
      onOpen(await api.openStory(root))
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(null)
    }
  }

  const ready = providers.filter((p) => p.available)

  return (
    <div className="library">
      <header className="library__head">
        <div>
          <p className="eyebrow">The library</p>
          <h1 className="library__title">Every story is a book.</h1>
        </div>

        <ul className="providers" aria-label="AI backends">
          {providers.map((p) => (
            <li key={p.id} className="providers__item">
              <span className={`dot ${p.available ? 'dot--on' : 'dot--off'}`} aria-hidden="true" />
              <span>{p.displayName}</span>
              <span className="providers__state">{p.available ? 'ready' : 'not installed'}</span>
            </li>
          ))}
        </ul>
      </header>

      {ready.length === 0 && providers.length > 0 && (
        <p className="banner banner--crit">
          No AI backend is installed. Install Claude Code or Codex, then reopen the app.
        </p>
      )}

      {warnings.map((w) => (
        <p key={w} className="banner banner--warn">
          {w}
        </p>
      ))}

      {error && <p className="banner banner--crit">{error}</p>}

      <section className="shelf" aria-label="Stories">
        {stories === null ? (
          <p className="shelf__empty">Reading the shelf…</p>
        ) : stories.length === 0 ? (
          <p className="shelf__empty">
            Nothing bound yet. Name a story below and it gets its own folder, its own history, and
            its own world.
          </p>
        ) : (
          <ul className="shelf__row">
            {stories.map((s, i) => (
              <li key={s.root}>
                <button
                  type="button"
                  className="book"
                  data-cloth={s.cloth ?? CLOTHS[i % CLOTHS.length]}
                  onClick={() => void open(s.root)}
                  disabled={busy !== null}
                >
                  <span className="book__band" aria-hidden="true" />
                  <span className="book__title">{s.title}</span>
                  <span className="book__band" aria-hidden="true" />
                  <span className="book__count tabular">
                    {s.chapterCount === 0 ? '—' : s.chapterCount}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>

      <form
        className="bind"
        onSubmit={(e) => {
          e.preventDefault()
          void bind()
        }}
      >
        <label className="bind__label eyebrow" htmlFor="new-story">
          Bind a new story
        </label>
        <div className="bind__row">
          <input
            id="new-story"
            className="bind__input"
            value={title}
            placeholder="An elven mage, a magic shop, and a very long life"
            onChange={(e) => setTitle(e.target.value)}
            disabled={busy !== null}
          />
          <button type="submit" className="btn btn--gilt" disabled={busy !== null || !title.trim()}>
            {busy ?? 'Bind'}
          </button>
        </div>
      </form>
    </div>
  )
}
