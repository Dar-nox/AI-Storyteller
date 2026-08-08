import { useEffect, useState } from 'react'
import './App.css'

type Theme = 'light' | 'dark' | 'system'

export function App() {
  const [theme, setTheme] = useState<Theme>('system')

  useEffect(() => {
    const root = document.documentElement
    if (theme === 'system') root.removeAttribute('data-theme')
    else root.setAttribute('data-theme', theme)
  }, [theme])

  return (
    <div className="shell">
      <header className="shell__bar">
        <span className="eyebrow">AI Storyteller</span>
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

      <main className="shell__main">
        <div className="plate">
          <hr className="rule-gilt" />
          <p className="eyebrow">Scaffold</p>
          <h1 className="plate__title">The bindery is open.</h1>
          <p className="plate__lede">
            Electron, Vite and React are wired together, the Bindery palette resolves in all three
            theme states, and the preload bridge is exposed. Nothing is bound yet.
          </p>
          <dl className="facts">
            <div>
              <dt>Bridge</dt>
              <dd className="tabular">{typeof window.storyteller === 'object' ? 'connected' : 'missing'}</dd>
            </div>
            <div>
              <dt>Next</dt>
              <dd>Provider layer</dd>
            </div>
          </dl>
        </div>
      </main>
    </div>
  )
}
