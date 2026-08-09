import { useEffect, useState } from 'react'
import type { StorySnapshot } from '@shared/ipc'
import { Library } from './routes/Library'
import { Reader } from './routes/Reader'
import { api } from './lib/api'
import './App.css'

type Theme = 'light' | 'dark' | 'system'

export function App() {
  const [theme, setTheme] = useState<Theme>('system')
  const [story, setStory] = useState<StorySnapshot | null>(null)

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
        {story ? (
          <Reader
            snapshot={story}
            onSnapshot={setStory}
            onLeave={() => {
              void api.closeStory()
              setStory(null)
            }}
          />
        ) : (
          <Library onOpen={setStory} />
        )}
      </div>
    </div>
  )
}
