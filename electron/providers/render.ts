import type { GenerateRequest, Msg } from '../../shared/chunk'

/**
 * Rendering the request into text, identically for every backend.
 *
 * We rebuild context from our own node tree each turn rather than relying on any
 * provider's session, so the conversation has to be expressed as text somewhere.
 * Doing it here — once, provider-neutrally — is what keeps a chapter written by
 * Codex reading like one written by Claude: every backend receives the same
 * bytes, only the delivery mechanism differs.
 */

export function renderMessages(messages: Msg[]): string {
  return messages
    .map((m) => (m.role === 'user' ? m.content : `<previously_written>\n${m.content}\n</previously_written>`))
    .join('\n\n')
}

/**
 * For backends with no system-prompt channel (Codex, most CLIs), the system text
 * is prepended. Claude passes it through `systemPrompt` instead — same content,
 * different door.
 */
export function renderFullPrompt(req: GenerateRequest): string {
  const parts = [req.system, ...req.guides, renderMessages(req.messages)]
  return parts.filter((p) => p && p.trim().length > 0).join('\n\n---\n\n')
}

/**
 * Usage-limit detection, pooled across vendors.
 *
 * This is what triggers failover, so a missed match means the story stops dead
 * instead of continuing on another backend. Prefer over-matching: the cost of a
 * false positive is one unnecessary provider switch, the cost of a false
 * negative is a dead end mid-scene.
 *
 * The Claude Agent SDK exports its own prefix list (USAGE_LIMIT_ERROR_PREFIXES);
 * the claude adapter checks that in addition to these patterns.
 */
const USAGE_LIMIT_PATTERNS: RegExp[] = [
  /usage limit/i,
  /rate limit/i,
  /out of usage/i,
  /quota (exceeded|exhausted)/i,
  /insufficient (credits|quota)/i,
  /too many requests/i,
  /upgrade to (plus|pro)/i,
  /try again (at|after|in)\b/i,
  /resets? (at|in)\b/i,
]

export function looksLikeUsageLimit(message: string): boolean {
  return USAGE_LIMIT_PATTERNS.some((re) => re.test(message))
}

const AUTH_PATTERNS: RegExp[] = [
  /not (logged in|authenticated)/i,
  /unauthorized/i,
  /invalid api key/i,
  /authentication (failed|required)/i,
  /please (run )?(`)?(claude )?login/i,
]

export function looksLikeAuthFailure(message: string): boolean {
  return AUTH_PATTERNS.some((re) => re.test(message))
}

/** Short human-readable label for the margin strip. Never shown in the prose. */
export function summariseTool(name: string, detail?: string): string {
  const trimmed = (detail ?? '').replace(/\s+/g, ' ').trim()
  if (!trimmed) return name
  return trimmed.length > 80 ? `${trimmed.slice(0, 77)}…` : trimmed
}
