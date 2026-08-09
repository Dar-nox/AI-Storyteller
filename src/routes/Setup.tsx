import { useEffect, useState } from 'react'
import type { Chunk } from '@shared/chunk'
import type { StorySnapshot } from '@shared/ipc'
import { api } from '../lib/api'
import './Setup.css'

/**
 * Seed → world → style → opening → Start.
 *
 * The review step is not decoration. For an established fiction the model's
 * knowledge is uneven, and this is the only place a wrong fact is cheap to fix —
 * once chapters are written on top of it, it is canon.
 */

interface Props {
  snapshot: StorySnapshot
  onSnapshot: (s: StorySnapshot) => void
  onStart: (openingPrompt: string) => void
  onSkip: () => void
}

type Step = 'seed' | 'building' | 'review' | 'style' | 'opening'

const PRESETS = [
  { id: 'bold-quotes', label: 'Dialogue in bold quotes', text: 'Character dialogue is enclosed in double quotes AND bold, like **"this"**.' },
  { id: 'third-past', label: 'Third person, past tense', text: 'Write in third person, past tense.' },
  { id: 'first-present', label: 'First person, present tense', text: 'Write in first person, present tense.' },
  { id: 'long-scenes', label: 'Long scenes', text: 'Write long, unhurried scenes — 800–1200 words per chapter.' },
  { id: 'short-scenes', label: 'Short scenes', text: 'Keep chapters short and quick — 300–500 words.' },
  { id: 'no-summary', label: 'Never summarise', text: 'Never summarise events. Always dramatise them as scenes.' },
  { id: 'sparse', label: 'Sparse prose', text: 'Keep prose sparse and concrete. Avoid ornate description.' },
  { id: 'inner', label: 'Show inner thought', text: 'Include the viewpoint character’s inner thoughts and reactions.' },
]

export function Setup({ snapshot, onSnapshot, onStart, onSkip }: Props) {
  const [step, setStep] = useState<Step>('seed')
  const [seed, setSeed] = useState('')
  const [existing, setExisting] = useState(false)
  const [files, setFiles] = useState<string[]>([])
  const [picked, setPicked] = useState<string[]>(['bold-quotes', 'third-past'])
  const [extra, setExtra] = useState('')
  const [openings, setOpenings] = useState<string[] | null>(null)
  const [opening, setOpening] = useState('')
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    return api.onChunk((chunk: Chunk) => {
      if (chunk.type === 'tool') setFiles((f) => [...f, chunk.summary])
      if (chunk.type === 'error') setError(chunk.message)
    })
  }, [])

  async function build() {
    setStep('building')
    setFiles([])
    setError(null)
    try {
      onSnapshot(await api.worldbuild(seed.trim(), existing))
      setStep('review')
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
      setStep('seed')
    }
  }

  async function saveStyle() {
    const text = [...PRESETS.filter((p) => picked.includes(p.id)).map((p) => p.text), extra.trim()]
      .filter(Boolean)
      .join('\n')
    onSnapshot(await api.setInstructions(`# Style instructions\n\n${text}\n`))
    setStep('opening')
    setOpenings(null)
    try {
      setOpenings(await api.openings())
    } catch {
      setOpenings([]) // suggestions are a convenience, not a requirement
    }
  }

  return (
    <div className="setup">
      <ol className="steps" aria-label="Setup progress">
        {(['seed', 'review', 'style', 'opening'] as const).map((s, i) => (
          <li
            key={s}
            className="steps__item"
            aria-current={step === s || (s === 'seed' && step === 'building')}
          >
            <span className="steps__num tabular">{i + 1}</span>
            <span>{s === 'seed' ? 'World' : s === 'review' ? 'Review' : s === 'style' ? 'Style' : 'Opening'}</span>
          </li>
        ))}
      </ol>

      {error && <p className="banner banner--crit">{error}</p>}

      {step === 'seed' && (
        <section className="panel">
          <hr className="rule-gilt" />
          <h2 className="panel__title">{snapshot.title}</h2>
          <p className="panel__lede">
            Describe the world. A paragraph is plenty — the point is to give enough that the codex
            can be built, not to write it yourself.
          </p>

          <div className="toggle" role="group" aria-label="World type">
            <button type="button" aria-pressed={!existing} onClick={() => setExisting(false)}>
              Original world
            </button>
            <button type="button" aria-pressed={existing} onClick={() => setExisting(true)}>
              Existing fiction
            </button>
          </div>

          <textarea
            className="panel__box"
            rows={8}
            value={seed}
            placeholder={
              existing
                ? 'Frieren: Beyond Journey’s End — after the hero party defeats the Demon King, the elven mage outlives them all.'
                : 'A city where magic is administered like a civil service, and every spell must be filed in triplicate.'
            }
            onChange={(e) => setSeed(e.target.value)}
          />

          <div className="panel__actions">
            <button type="button" className="btn" onClick={onSkip}>
              Skip — I&apos;ll build it myself
            </button>
            <button type="button" className="btn btn--gilt" disabled={seed.trim().length < 12} onClick={() => void build()}>
              Build the world
            </button>
          </div>
        </section>
      )}

      {step === 'building' && (
        <section className="panel">
          <hr className="rule-gilt" />
          <h2 className="panel__title">Building the codex</h2>
          <p className="panel__lede">Notes appear as they are written.</p>
          <ul className="filetree">
            {files.length === 0 ? (
              <li className="filetree__wait">Reading the seed…</li>
            ) : (
              files.map((f, i) => <li key={`${f}-${i}`}>{f}</li>)
            )}
          </ul>
        </section>
      )}

      {step === 'review' && (
        <section className="panel">
          <hr className="rule-gilt" />
          <h2 className="panel__title">{snapshot.noteCount} notes</h2>
          <p className="panel__lede">
            Check these before the story starts. Anything wrong here becomes canon once chapters are
            written on top of it. You can edit notes any time from the codex.
          </p>
          <ul className="notes">
            {snapshot.notes.map((n) => (
              <li key={n.path} className="notes__item">
                <span className="notes__type eyebrow">{n.type}</span>
                <span className="notes__path">{n.path.replace(/^world\//, '')}</span>
                <span className="notes__summary">{n.summary}</span>
              </li>
            ))}
          </ul>
          <div className="panel__actions">
            <button type="button" className="btn" onClick={() => setStep('seed')}>
              Rebuild
            </button>
            <button type="button" className="btn btn--gilt" onClick={() => setStep('style')}>
              Looks right
            </button>
          </div>
        </section>
      )}

      {step === 'style' && (
        <section className="panel">
          <hr className="rule-gilt" />
          <h2 className="panel__title">How should it read?</h2>
          <p className="panel__lede">
            Every backend reads this, so it is what holds the voice steady if one hands over to
            another.
          </p>
          <div className="presets">
            {PRESETS.map((p) => (
              <button
                key={p.id}
                type="button"
                className="chip"
                aria-pressed={picked.includes(p.id)}
                onClick={() =>
                  setPicked((cur) =>
                    cur.includes(p.id) ? cur.filter((x) => x !== p.id) : [...cur, p.id],
                  )
                }
              >
                {p.label}
              </button>
            ))}
          </div>
          <textarea
            className="panel__box"
            rows={5}
            value={extra}
            placeholder="Anything else. Write it as an instruction, e.g. &quot;Never end a chapter on a cliffhanger.&quot;"
            onChange={(e) => setExtra(e.target.value)}
          />
          <div className="panel__actions">
            <button type="button" className="btn btn--gilt" onClick={() => void saveStyle()}>
              Save and continue
            </button>
          </div>
        </section>
      )}

      {step === 'opening' && (
        <section className="panel">
          <hr className="rule-gilt" />
          <h2 className="panel__title">Where does it open?</h2>
          {openings === null ? (
            <p className="panel__lede">Thinking of a few ways in…</p>
          ) : (
            <ul className="openings">
              {openings.map((o) => (
                <li key={o}>
                  <button
                    type="button"
                    className="openings__item"
                    aria-pressed={opening === o}
                    onClick={() => setOpening(o)}
                  >
                    {o}
                  </button>
                </li>
              ))}
            </ul>
          )}
          <textarea
            className="panel__box"
            rows={4}
            value={opening}
            placeholder="Or write your own opening."
            onChange={(e) => setOpening(e.target.value)}
          />
          <div className="panel__actions">
            <button
              type="button"
              className="btn btn--gilt"
              disabled={opening.trim().length < 10}
              onClick={() => onStart(opening.trim())}
            >
              Start the story
            </button>
          </div>
        </section>
      )}
    </div>
  )
}
