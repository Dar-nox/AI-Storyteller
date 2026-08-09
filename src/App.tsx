import { useEffect, useState } from 'react'
import type { StorySnapshot } from '@shared/ipc'
import { Library } from './routes/Library'
import { Reader } from './routes/Reader'
import { Setup } from './routes/Setup'
import { Settings } from './routes/Settings'
import { api } from './lib/api'
import './App.css'

type Theme = 'light' | 'dark' | 'system'

export function App() {
  const [theme, setTheme] = useState<Theme>('system')
  const [story, setStory] = useState<StorySnapshot | null>(null)
  const [openingPrompt, setOpeningPrompt] = useState<string | null>(null)

  /**
   * Whether the wizard is showing. Seeded from the story's own
   * `setupComplete` flag rather than inferred from whether the vault looks
   * empty — the scaffold seeds files of its own, so "has notes" answers a
   * different question, and guessing sent people straight past setup.
   */
  const [showSetup, setShowSetup] = useState(false)
  const [showSettings, setShowSettings] = useState(false)

  useEffect(() => {
    const root = document.documentElement
    if (theme === 'system') root.removeAttribute('data-theme')
    else root.setAttribute('data-theme', theme)
  }, [theme])

  function leave() {
    void api.closeStory()
    setStory(null)
    setShowSetup(false)
    setOpeningPrompt(null)
  }

  function finishSetup(prompt?: string) {
    void api.finishSetup().then(setStory)
    if (prompt) setOpeningPrompt(prompt)
    setShowSetup(false)
  }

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
          <button
            type="button"
            className="chip"
            aria-pressed={showSettings}
            onClick={() => setShowSettings((v) => !v)}
          >
            Settings
          </button>
        </div>
      </header>

      <div className="shell__body">
        {showSettings ? (
          <Settings onClose={() => setShowSettings(false)} />
        ) : !story ? (
          <Library
            onOpen={(s) => {
              setStory(s)
              setShowSetup(!s.setupComplete)
              setOpeningPrompt(null)
            }}
          />
        ) : showSetup ? (
          <Setup
            snapshot={story}
            onSnapshot={setStory}
            onSkip={() => finishSetup()}
            onStart={(prompt) => finishSetup(prompt)}
          />
        ) : (
          <Reader
            snapshot={story}
            onSnapshot={setStory}
            autoPrompt={openingPrompt}
            onAutoPromptConsumed={() => setOpeningPrompt(null)}
            onBuildWorld={() => setShowSetup(true)}
            onLeave={leave}
          />
        )}
      </div>
    </div>
  )
}
