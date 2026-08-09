import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Chunk, GenerateRequest, Provider } from '../../shared/chunk'
import { renderFullPrompt, looksLikeAuthFailure, looksLikeUsageLimit } from './render'
import { probeBinary, spawnCli } from './spawn'

/**
 * Antigravity CLI (`agy`), verified against 1.1.5.
 *
 *   agy --print "<prompt>"            single non-interactive turn, plain stdout
 *   --model <id>                      `agy models` lists them (gemini-3.x, claude-*)
 *   --effort low|medium|high          no xhigh/max — clamped below
 *   --add-dir <dir>                   workspace directory
 *
 * Three things differ from the other backends and shape this adapter:
 *
 * 1. It is NOT on PATH. The installer puts it under %LOCALAPPDATA%\agy\bin, so
 *    probing the bare name reports "not installed" even when it is.
 * 2. There is NO stdin. `--print` takes the prompt as an argument, and Windows
 *    caps a command line near 32K characters — which a story with several
 *    chapters of context blows past. Long prompts are handed over as a file
 *    inside the story's own .storyteller/ directory instead.
 * 3. There is NO read-only mode. Codex has `-s read-only` and the Claude SDK has
 *    an allowlist; agy has neither, so the narrator's read-only contract cannot
 *    be enforced here — only asked for. Every turn is committed to git, so an
 *    unwanted write is visible and revertable, but this is a genuine weakening
 *    of the invariant and is documented in docs/architecture.md.
 */

/** Comfortably under the ~32K Windows command-line cap, leaving room for flags. */
const MAX_INLINE_PROMPT = 8000

const WINDOWS_INSTALL = process.env['LOCALAPPDATA']
  ? join(process.env['LOCALAPPDATA'], 'agy', 'bin', 'agy.exe')
  : ''

/** PATH first, then the known install location. */
function resolveBin(): string {
  return WINDOWS_INSTALL && existsSync(WINDOWS_INSTALL) ? WINDOWS_INSTALL : 'agy'
}

let availability: Promise<boolean> | undefined

export const antigravityProvider: Provider = {
  id: 'antigravity',
  displayName: 'Antigravity',
  capabilities: { fileTools: true, promptCaching: false, reportsUsage: false, enforcesReadOnly: false },

  available() {
    availability ??= probeBinary(resolveBin(), ['--version'])
    return availability
  },

  async *generate(req: GenerateRequest, signal: AbortSignal): AsyncIterable<Chunk> {
    const full = renderFullPrompt(req)

    // Long prompts go via a file; the pointer keeps the argument tiny.
    let promptArg = full
    let needsFileAccess = false
    if (full.length > MAX_INLINE_PROMPT) {
      const dir = join(req.vaultPath, '.storyteller')
      mkdirSync(dir, { recursive: true })
      // Inside the story and already gitignored, so it never pollutes the vault
      // or the story's history.
      writeFileSync(join(dir, 'turn-prompt.md'), full)
      promptArg = [
        'Read the file .storyteller/turn-prompt.md in this directory and follow it exactly.',
        'It contains your full instructions and all the context you need.',
        'Output only what it asks for. Do not create or modify any files.',
      ].join(' ')
      needsFileAccess = true
    }

    const args = [
      '--print',
      promptArg,
      '--add-dir',
      req.vaultPath,
      ...(req.model ? ['--model', req.model] : []),
      // agy tops out at high.
      ...(req.effort ? ['--effort', req.effort === 'xhigh' || req.effort === 'max' ? 'high' : req.effort] : []),
      // Only granted when the turn genuinely has to read its prompt off disk.
      ...(needsFileAccess ? ['--dangerously-skip-permissions'] : []),
    ]

    const run = spawnCli(resolveBin(), args, { cwd: req.vaultPath })

    const onAbort = () => run.child.kill()
    if (signal.aborted) onAbort()
    else signal.addEventListener('abort', onAbort, { once: true })

    let sawText = false

    try {
      // Plain text, not JSONL — everything on stdout is the response.
      for await (const line of run.lines()) {
        if (signal.aborted) break
        sawText = true
        yield { type: 'text', text: `${line}\n` }
      }

      const exitCode = await new Promise<number>((resolve) => {
        if (run.child.exitCode !== null) resolve(run.child.exitCode)
        else run.child.on('close', (code) => resolve(code ?? 0))
      })

      if (signal.aborted) {
        yield { type: 'error', kind: 'aborted', message: 'Generation stopped.' }
        return
      }

      const stderr = run.stderr().trim()
      if (exitCode !== 0 || !sawText) {
        yield {
          type: 'error',
          kind: looksLikeUsageLimit(stderr)
            ? 'usage_limit'
            : looksLikeAuthFailure(stderr)
              ? 'auth'
              : 'other',
          message: stderr || `Antigravity exited with code ${exitCode} and no prose.`,
        }
        return
      }

      // agy reports no token counts, so the meter stays honest by reporting none
      // rather than inventing an estimate.
      yield { type: 'done' }
    } finally {
      signal.removeEventListener('abort', onAbort)
      if (run.child.exitCode === null) run.child.kill()
    }
  },
}
