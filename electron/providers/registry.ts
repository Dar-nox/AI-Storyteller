import type { Chunk, GenerateRequest, Provider, ProviderId } from '../../shared/chunk'
import { antigravityProvider } from './antigravity'
import { claudeProvider } from './claude'
import { codexProvider } from './codex'

/**
 * The provider registry and the failover walk.
 *
 * Everything above this file deals in `Chunk`s and provider ids — never in a
 * specific backend. Adding a provider means adding one adapter file and one
 * entry here.
 */

const PROVIDERS: Provider[] = [claudeProvider, codexProvider, antigravityProvider]

const byId = new Map<ProviderId, Provider>(PROVIDERS.map((p) => [p.id, p]))

export function getProvider(id: ProviderId): Provider | undefined {
  return byId.get(id)
}

export interface ProviderStatus {
  id: ProviderId
  displayName: string
  available: boolean
}

/** Probed once and cached; Settings reads this, generation never does. */
let statusCache: Promise<ProviderStatus[]> | undefined

export function providerStatuses(refresh = false): Promise<ProviderStatus[]> {
  if (refresh) statusCache = undefined
  statusCache ??= Promise.all(
    PROVIDERS.map(async (p) => ({
      id: p.id,
      displayName: p.displayName,
      available: await p.available(),
    })),
  )
  return statusCache
}

export interface GenerateOutcome {
  /** Which provider actually produced the prose. */
  provider: ProviderId
  /** Providers that declined before it, and why. Drives the "continued on X" toast. */
  fellBackFrom: { provider: ProviderId; reason: string }[]
}

/**
 * Run a turn, walking the preference list when a provider is out of usage.
 *
 * Failover only triggers before any prose has been emitted. Once text has
 * reached the reader we do not switch mid-paragraph — a chapter stitched from
 * two models reads worse than a clean retry, and the caller can regenerate.
 */
export interface FailoverOptions {
  onOutcome?: (outcome: GenerateOutcome) => void
  /** Test seam. Defaults to the real registry; never used in production code. */
  lookup?: (id: ProviderId) => Provider | undefined
}

export async function* generateWithFailover(
  order: ProviderId[],
  req: GenerateRequest,
  signal: AbortSignal,
  opts: FailoverOptions = {},
): AsyncIterable<Chunk> {
  const { onOutcome, lookup = (id: ProviderId) => byId.get(id) } = opts
  const fellBackFrom: { provider: ProviderId; reason: string }[] = []
  let lastError: Chunk | undefined

  for (const id of order) {
    if (signal.aborted) break

    const provider = lookup(id)
    if (!provider) continue
    if (!(await provider.available())) {
      fellBackFrom.push({ provider: id, reason: 'not installed' })
      continue
    }

    let emittedText = false
    let switchReason: string | undefined

    for await (const chunk of provider.generate(req, signal)) {
      if (chunk.type === 'text') emittedText = true

      if (chunk.type === 'error') {
        lastError = chunk
        // Only usage limits are worth another provider's time, and only if this
        // one hadn't already started writing.
        if (chunk.kind === 'usage_limit' && !emittedText) {
          switchReason = chunk.message
          break
        }
        yield chunk
        return
      }

      yield chunk

      if (chunk.type === 'done') {
        onOutcome?.({ provider: id, fellBackFrom })
        return
      }
    }

    if (switchReason) {
      fellBackFrom.push({ provider: id, reason: switchReason })
      continue
    }

    // Stream ended without done or a fatal error (killed process, aborted).
    if (signal.aborted) break
  }

  yield (
    lastError ?? {
      type: 'error',
      kind: 'not_available',
      message:
        fellBackFrom.length > 0
          ? `No provider could write this turn. Tried: ${fellBackFrom.map((f) => f.provider).join(', ')}.`
          : 'No AI provider is installed. Install Claude Code or Codex, then reopen Settings.',
    }
  )
}
