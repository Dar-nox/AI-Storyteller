import { mkdtempSync, rmSync, writeFileSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { Chunk, GenerateRequest, Provider } from '../../shared/chunk'
import { antigravityProvider } from './antigravity'
import { claudeProvider } from './claude'
import { codexProvider } from './codex'

/**
 * Live parity: every installed backend must emit the same normalised stream.
 *
 * This spends real usage, so the prompt is deliberately tiny. Providers that
 * are not installed are skipped. A provider that is installed but out of usage
 * is reported as such rather than failing — that's an account condition, not a
 * defect — but it does mean parity is unproven for that backend until it's
 * available again.
 */

const VALID_TYPES = new Set(['text', 'tool', 'usage', 'error', 'done'])
const PROVIDERS: Provider[] = [claudeProvider, codexProvider, antigravityProvider]

let vault: string

beforeAll(() => {
  vault = mkdtempSync(join(tmpdir(), 'storyteller-parity-'))
  mkdirSync(join(vault, 'world'), { recursive: true })
  writeFileSync(
    join(vault, 'world', 'INDEX.md'),
    '# Index\n\n- `world/characters/frieren.md` — Elven mage, ~1000 years old.\n',
  )
})

afterAll(() => {
  if (vault) rmSync(vault, { recursive: true, force: true })
})

function request(): GenerateRequest {
  return {
    system:
      'You are a narrator. Reply with exactly the single word PONG. No preamble, no punctuation, no explanation.',
    guides: [],
    messages: [{ role: 'user', content: 'Say PONG.' }],
    vaultPath: vault,
    readOnly: true,
  }
}

async function drain(provider: Provider): Promise<Chunk[]> {
  const controller = new AbortController()
  const chunks: Chunk[] = []
  for await (const c of provider.generate(request(), controller.signal)) chunks.push(c)
  return chunks
}

describe('provider parity (live)', () => {
  for (const provider of PROVIDERS) {
    it(`${provider.id} emits a well-formed chunk stream`, async (ctx) => {
      if (!(await provider.available())) {
        ctx.skip(`${provider.id} is not installed`)
        return
      }

      const chunks = await drain(provider)

      // Contract holds regardless of outcome.
      expect(chunks.length).toBeGreaterThan(0)
      for (const c of chunks) expect(VALID_TYPES.has(c.type)).toBe(true)

      const terminal = chunks.at(-1)
      expect(['done', 'error']).toContain(terminal?.type)

      if (terminal?.type === 'error') {
        if (terminal.kind === 'usage_limit') {
          // Not a defect: the backend is out of usage. Recorded, not failed.
          ctx.skip(`${provider.id} is out of usage: ${terminal.message}`)
          return
        }
        throw new Error(`${provider.id} failed: [${terminal.kind}] ${terminal.message}`)
      }

      // Succeeded, so it must actually have produced prose.
      const text = chunks
        .filter((c): c is Extract<Chunk, { type: 'text' }> => c.type === 'text')
        .map((c) => c.text)
        .join('')
      expect(text.trim().length).toBeGreaterThan(0)
      expect(text.toUpperCase()).toContain('PONG')

      // Usage is reported only by backends that expose token counts. Antigravity
      // does not, and the meter shows nothing for it rather than guessing —
      // so the capability flag is what's asserted, not a blanket requirement.
      const usage = chunks.find((c) => c.type === 'usage')
      if (provider.capabilities.reportsUsage) {
        expect(usage, `${provider.id} claims to report usage but did not`).toBeDefined()
      } else {
        expect(usage, `${provider.id} reported usage it cannot actually measure`).toBeUndefined()
      }
    })
  }
})
