import { useEffect, useState } from 'react'
import type { StorySnapshot } from '@shared/ipc'
import { Library } from './routes/Library'
import { Reader } from './routes/Reader'
import { Setup } from './routes/Setup'
import { api } from './lib/api'
import './App.css'

type Theme = 'light' | 'dark' | 'system'

/** A story that has neither notes nor chapters has never been set up. */
function needsSetup(s: StorySnapshot): boolean {
  return s.noteCount === 0 && s.turns.length === 0
}

export function App() {
  const [theme, setTheme] = useState<Theme>('system')
  const [story, setStory] = useState<StorySnapshot | null>(null)
  const [setupDone, setSetupDone] = useState(false)
  const [openingPrompt, setOpeningPrompt] = useState<string | null>(null)

  useEffect(() => {
    const root = document.documentElement
    if (theme === 'system') root.removeAttribute('data-theme')
    else root.setAttribute('data-theme', theme)
  }, [theme])

  return (
    <div className="shell">
      <header className="shell__bar">
        <span className="eyebrow">{story ? story.title : 'AI Storyteller'}</span>
        <div className="shell__themes" role="group" aria-label="Theme">
          {(['light', 'system', 'dark'] as const).map((t) => (
            <button
              key={t}
              type="button"
              className="chip"
              aria-pressed={theme === t}
              onClick={() => setTheme(t)}
            >
              {t}
            </button>
          ))}
        </div>
      </header>

      <div className="shell__body">
        {!story ? (
          <Library
            onOpen={(s) => {
              setStory(s)
              setSetupDone(false)
              setOpeningPrompt(null)
            }}
          />
        ) : needsSetup(story) && !setupDone ? (
          <Setup
            snapshot={story}
            onSnapshot={setStory}
            onSkip={() => setSetupDone(true)}
            onStart={(prompt) => {
              setOpeningPrompt(prompt)
              setSetupDone(true)
            }}
          />
        ) : (
          <Reader
            snapshot={story}
            onSnapshot={setStory}
            autoPrompt={openingPrompt}
            onAutoPromptConsumed={() => setOpeningPrompt(null)}
            onLeave={() => {
              void api.closeStory()
              setStory(null)
              setSetupDone(false)
              setOpeningPrompt(null)
            }}
          />
        )}
      </div>
    </div>
  )
}
