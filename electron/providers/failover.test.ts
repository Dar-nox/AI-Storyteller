import { describe, expect, it } from 'vitest'
import type { Chunk, GenerateRequest, Provider, ProviderId } from '../../shared/chunk'
import { generateWithFailover } from './registry'

/**
 * Failover behaviour, tested with fake providers so it runs anywhere — no CLI,
 * no network, no usage. The real backends are covered by parity.test.ts.
 *
 * These assertions encode promises the app makes to the reader: a usage limit
 * must not end a story, and a chapter must never be stitched from two models.
 */

const req: GenerateRequest = {
  system: 'system',
  guides: [],
  messages: [{ role: 'user', content: 'Continue.' }],
  vaultPath: '/tmp/vault',
  readOnly: true,
}

function fake(id: ProviderId, chunks: Chunk[], available = true): Provider {
  return {
    id,
    displayName: id,
    capabilities: {
      fileTools: false,
      promptCaching: false,
      reportsUsage: false,
      enforcesReadOnly: false,
    },
    available: async () => available,
    // eslint-disable-next-line require-yield
    async *generate() {
      for (const c of chunks) yield c
    },
  }
}

async function collect(
  order: ProviderId[],
  table: Partial<Record<ProviderId, Provider>>,
): Promise<{ chunks: Chunk[]; served?: ProviderId }> {
  const chunks: Chunk[] = []
  let served: ProviderId | undefined

  for await (const c of generateWithFailover(order, req, new AbortController().signal, {
    lookup: (id) => table[id],
    onOutcome: (o) => {
      served = o.provider
    },
  })) {
    chunks.push(c)
  }

  return { chunks, served }
}

describe('chunk contract', () => {
  it('only ever contains provider-neutral chunk types', () => {
    const valid = new Set(['text', 'tool', 'usage', 'error', 'done'])
    const sample: Chunk[] = [
      { type: 'text', text: 'x' },
      { type: 'tool', name: 'Read', summary: 'world/INDEX.md' },
      { type: 'usage', input: 1, output: 2, cached: 3 },
      { type: 'error', kind: 'usage_limit', message: 'limit' },
      { type: 'done' },
    ]
    for (const c of sample) expect(valid.has(c.type)).toBe(true)
  })
})

describe('generateWithFailover', () => {
  it('passes chunks straight through when the first provider succeeds', async () => {
    const claude = fake('claude', [
      { type: 'text', text: 'The shop smelled of vellum.' },
      { type: 'usage', input: 10, output: 5, cached: 8 },
      { type: 'done' },
    ])
    const { chunks, served } = await collect(['claude', 'codex'], { claude })

    expect(served).toBe('claude')
    expect(chunks.filter((c) => c.type === 'text')).toHaveLength(1)
    expect(chunks.at(-1)?.type).toBe('done')
  })

  it('falls through to the next provider on a usage limit', async () => {
    const claude = fake('claude', [{ type: 'error', kind: 'usage_limit', message: "You've hit your limit" }])
    const codex = fake('codex', [{ type: 'text', text: 'She did not look up.' }, { type: 'done' }])

    const { chunks, served } = await collect(['claude', 'codex'], { claude, codex })

    expect(served).toBe('codex')
    // The failed attempt must not leak its error to the reader.
    expect(chunks.some((c) => c.type === 'error')).toBe(false)
    expect(chunks.filter((c) => c.type === 'text').map((c) => (c as { text: string }).text)).toEqual([
      'She did not look up.',
    ])
  })

  it('does NOT switch mid-chapter once prose has started', async () => {
    // A chapter stitched from two models reads worse than a clean retry.
    const claude = fake('claude', [
      { type: 'text', text: 'Half a paragraph…' },
      { type: 'error', kind: 'usage_limit', message: 'limit reached mid-turn' },
    ])
    const codex = fake('codex', [{ type: 'text', text: 'SHOULD NOT APPEAR' }, { type: 'done' }])

    const { chunks } = await collect(['claude', 'codex'], { claude, codex })

    const texts = chunks.filter((c) => c.type === 'text').map((c) => (c as { text: string }).text)
    expect(texts).toEqual(['Half a paragraph…'])
    expect(chunks.at(-1)).toMatchObject({ type: 'error', kind: 'usage_limit' })
  })

  it('does not fall through on non-usage errors', async () => {
    const claude = fake('claude', [{ type: 'error', kind: 'auth', message: 'not logged in' }])
    const codex = fake('codex', [{ type: 'text', text: 'SHOULD NOT APPEAR' }, { type: 'done' }])

    const { chunks } = await collect(['claude', 'codex'], { claude, codex })

    expect(chunks).toHaveLength(1)
    expect(chunks[0]).toMatchObject({ type: 'error', kind: 'auth' })
  })

  it('skips providers that are not installed', async () => {
    const claude = fake('claude', [{ type: 'text', text: 'nope' }, { type: 'done' }], false)
    const codex = fake('codex', [{ type: 'text', text: 'Frieren bought three grimoires.' }, { type: 'done' }])

    const { served } = await collect(['claude', 'codex'], { claude, codex })
    expect(served).toBe('codex')
  })

  it('reports a helpful error when nothing is available', async () => {
    const claude = fake('claude', [], false)
    const { chunks } = await collect(['claude'], { claude })

    expect(chunks).toHaveLength(1)
    expect(chunks[0]).toMatchObject({ type: 'error', kind: 'not_available' })
  })
})
