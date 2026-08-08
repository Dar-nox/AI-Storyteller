import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'

// Typefaces are bundled, not fetched — this is a local app with a strict CSP.
import '@fontsource/bodoni-moda/400.css'
import '@fontsource/bodoni-moda/600.css'
import '@fontsource/bodoni-moda/400-italic.css'
import '@fontsource-variable/literata/index.css'
import '@fontsource-variable/jetbrains-mono/index.css'

import './design/tokens.css'
import { App } from './App'

const root = document.getElementById('root')
if (!root) throw new Error('Root element missing from index.html')

createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
