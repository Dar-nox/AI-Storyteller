import type { Chunk, GenerateRequest, Provider } from '../../shared/chunk'
import { renderFullPrompt, looksLikeAuthFailure, looksLikeUsageLimit } from './render'
import { probeBinary, spawnCli } from './spawn'

/**
 * Antigravity CLI adapter (formerly Gemini CLI).
 *
 * ⚠️ UNVERIFIED. The CLI was not installed when this was written, so the flags
 * and output shape below are written to spec rather than tested. The adapter is
 * gated behind `available()`, so it simply will not appear in Settings until the
 * binary exists — it cannot break a story by being wrong in the meantime.
 *
 * It is deliberately forgiving: it tries JSONL first and falls back to treating
 * stdout as plain prose. That way a schema mismatch degrades to "the text still
 * arrives" rather than "the turn silently produces nothing".
 *
 * When the CLI is installed, verify: the non-interactive flag, whether a
 * JSON/JSONL output mode exists, the field carrying assistant text, the
 * working-directory flag (must scope to the story vault), and the flag that
 * suppresses user-level config (isolation vector — see docs/architecture.md).
 */

interface MaybeEvent {
  type?: string
  text?: string
  response?: string
  content?: string
  error?: string | { message?: string }
  usage?: { input_tokens?: number; output_tokens?: number; cached_content_token_count?: number }
}

function extractText(event: MaybeEvent): string | undefined {
  if (typeof event.text === 'string') return event.text
  if (typeof event.response === 'string') return event.response
  if (typeof event.content === 'string') return event.content
  return undefined
}

let availability: Promise<boolean> | undefined

export const antigravityProvider: Provider = {
  id: 'antigravity',
  displayName: 'Antigravity',
  capabilities: { fileTools: true, promptCaching: false },

  available() {
    availability ??= probeBinary('antigravity')
    return availability
  },

  async *generate(req: GenerateRequest, signal: AbortSignal): AsyncIterable<Chunk> {
    const args = [
      '--output-format',
      'json',
      ...(req.model ? ['-m', req.model] : []),
      '-p',
      '-', // prompt over stdin
    ]

    const run = spawnCli('antigravity', args, { cwd: req.vaultPath, stdin: renderFullPrompt(req) })

    const onAbort = () => run.child.kill()
    if (signal.aborted) onAbort()
    else signal.addEventListener('abort', onAbort, { once: true })

    let sawText = false
    let failed: Chunk | undefined

    try {
      for await (const line of run.lines()) {
        if (signal.aborted) break
        const trimmed = line.trim()
        if (!trimmed) continue

        if (!trimmed.startsWith('{')) {
          // Plain-text fallback: better to surface prose we didn't expect than
          // to drop the turn because the schema differed.
          sawText = true
          yield { type: 'text', text: `${trimmed}\n` }
          continue
        }

        let event: MaybeEvent
        try {
          event = JSON.parse(trimmed) as MaybeEvent
        } catch {
          sawText = true
          yield { type: 'text', text: `${trimmed}\n` }
          continue
        }

        const errText =
          typeof event.error === 'string' ? event.error : (event.error?.message ?? undefined)
        if (errText) {
          failed = {
            type: 'error',
            kind: looksLikeUsageLimit(errText)
              ? 'usage_limit'
              : looksLikeAuthFailure(errText)
                ? 'auth'
                : 'other',
            message: errText,
          }
          continue
        }

        const text = extractText(event)
        if (text) {
          sawText = true
          yield { type: 'text', text }
        }

        if (event.usage) {
          yield {
            type: 'usage',
            input: event.usage.input_tokens ?? 0,
            output: event.usage.output_tokens ?? 0,
            cached: event.usage.cached_content_token_count ?? 0,
          }
        }
      }

      const exitCode = await new Promise<number>((resolve) => {
        if (run.child.exitCode !== null) resolve(run.child.exitCode)
        else run.child.on('close', (code) => resolve(code ?? 0))
      })

      if (signal.aborted) {
        yield { type: 'error', kind: 'aborted', message: 'Generation stopped.' }
        return
      }
      if (failed) {
        yield failed
        return
      }
      if (exitCode !== 0) {
        const stderr = run.stderr().trim()
        yield {
          type: 'error',
          kind: looksLikeUsageLimit(stderr) ? 'usage_limit' : 'other',
          message: stderr || `Antigravity exited with code ${exitCode}.`,
        }
        return
      }
      if (!sawText) {
        yield { type: 'error', kind: 'other', message: 'Antigravity returned no prose for this turn.' }
        return
      }

      yield { type: 'done' }
    } finally {
      signal.removeEventListener('abort', onAbort)
      if (run.child.exitCode === null) run.child.kill()
    }
  },
}
