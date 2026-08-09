/**
 * The provider-neutral wire format.
 *
 * Every AI backend — Claude Agent SDK, Codex, Antigravity, raw API — is
 * normalised into this stream. Nothing above the provider layer may branch on
 * which backend produced a chunk, and no backend-specific field may appear here.
 * If you find yourself wanting to add one, that logic belongs inside the adapter.
 */

export type ProviderId = 'claude' | 'codex' | 'antigravity' | 'api'

/** Why a generation stopped. `usage_limit` is what drives automatic failover. */
export type ErrorKind = 'usage_limit' | 'auth' | 'not_available' | 'aborted' | 'other'

export type Chunk =
  /** A delta of prose. The only chunk that reaches the reader column. */
  | { type: 'text'; text: string }
  /** A tool the agent invoked. Renders in the margin strip, never in the prose. */
  | { type: 'tool'; name: string; summary: string }
  /** Token accounting for the meter. `cached` is read-from-cache input tokens. */
  | { type: 'usage'; input: number; output: number; cached: number }
  | { type: 'error'; kind: ErrorKind; message: string }
  | { type: 'done' }

/** A single conversation turn, reconstructed from the story's own node tree. */
export interface Msg {
  role: 'user' | 'assistant'
  content: string
}

/** What a provider needs to generate one turn. */
export interface GenerateRequest {
  /** Stable prefix. Must be byte-identical across turns or prompt caching dies. */
  system: string
  /** Narration/archivist rules, delivered natively or inlined per adapter. */
  guides: string[]
  /** Rebuilt from the node tree every turn. We never rely on provider sessions. */
  messages: Msg[]
  /**
   * Working directory for the agent's file tools.
   * ALWAYS the story vault, NEVER the library root — this is the single rule
   * that keeps stories from reading each other. See docs/story-engine.md.
   */
  vaultPath: string
  /** Narrator turns are read-only so they cannot pollute the vault or the prose. */
  readOnly: boolean
  model?: string
  /**
   * How hard the model works. Adapters map this to whatever their backend calls
   * it — a native option for Claude, a config override for Codex — and ignore it
   * where the backend has no equivalent.
   */
  effort?: EffortLevel
  thinking?: ThinkingMode
}

/** Shared vocabulary. Not every backend honours every level; adapters clamp. */
export type EffortLevel = 'low' | 'medium' | 'high' | 'xhigh' | 'max'
export type ThinkingMode = 'adaptive' | 'disabled'

export interface ProviderCapabilities {
  /** Has native file tools (Read/Grep/Glob). If false, we resolve context ourselves. */
  fileTools: boolean
  promptCaching: boolean
  /**
   * Emits token counts. Antigravity's CLI reports none, so the meter shows
   * nothing for it rather than inventing an estimate.
   */
  reportsUsage: boolean
  /**
   * Can be constrained to read-only for narrator turns. Claude has an allowlist
   * and Codex has `-s read-only`; Antigravity has neither, so its narrator turns
   * are asked not to write rather than prevented from writing.
   */
  enforcesReadOnly: boolean
}

export interface Provider {
  readonly id: ProviderId
  readonly displayName: string
  readonly capabilities: ProviderCapabilities
  /** Binary present and authenticated. Probed at startup, cached. */
  available(): Promise<boolean>
  generate(req: GenerateRequest, signal: AbortSignal): AsyncIterable<Chunk>
}
