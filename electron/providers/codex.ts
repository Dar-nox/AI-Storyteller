import type { Chunk, GenerateRequest, Provider } from '../../shared/chunk'
import { renderFullPrompt, looksLikeAuthFailure, looksLikeUsageLimit, summariseTool } from './render'
import { probeBinary, spawnCli } from './spawn'

/**
 * Codex CLI adapter.
 *
 * Event schema (`codex exec --json`, JSONL on stdout), verified against the
 * installed 0.144 binary:
 *   thread.started · turn.started
 *   item.started | item.updated | item.completed  { item: { id, type, text? } }
 *   turn.completed { usage } · turn.failed { error } · error { message }
 * Item types: agent_message · reasoning · command_execution · file_change ·
 *             mcp_tool_call · web_search · todo_list · error
 *
 * Flags chosen for the invariants rather than convenience:
 *   -C <vault>             working root is the story, never the library
 *   --ignore-user-config   the host's ~/.codex/config.toml never colours a story
 *   --ephemeral            no session files; we own history in our node tree
 *   -s read-only           enforces the narrator's read-only contract in the sandbox
 *   --json                 JSONL events
 * The prompt goes over stdin (`-`) so no length limit or shell quoting applies.
 */

interface CodexEvent {
  type: string
  message?: string
  error?: { message?: string }
  item?: { id?: string; type?: string; text?: string; command?: string; path?: string; query?: string }
  usage?: { input_tokens?: number; output_tokens?: number; cached_input_tokens?: number }
}

let availability: Promise<boolean> | undefined

export const codexProvider: Provider = {
  id: 'codex',
  displayName: 'Codex',
  capabilities: { fileTools: true, promptCaching: false, reportsUsage: true, enforcesReadOnly: true },

  available() {
    availability ??= probeBinary('codex')
    return availability
  },

  async *generate(req: GenerateRequest, signal: AbortSignal): AsyncIterable<Chunk> {
    const args = [
      'exec',
      '--json',
      '--ephemeral',
      '--ignore-user-config',
      '--skip-git-repo-check',
      '--color',
      'never',
      '-s',
      req.readOnly ? 'read-only' : 'workspace-write',
      '-C',
      req.vaultPath,
      ...(req.model ? ['-m', req.model] : []),
      // Codex has no xhigh; clamp rather than send a value it will reject.
      ...(req.effort ? ['-c', `model_reasoning_effort="${req.effort === 'xhigh' ? 'high' : req.effort}"`] : []),
      ...(req.thinking === 'disabled' ? ['-c', 'model_reasoning_effort="minimal"'] : []),
      '-',
    ]

    const run = spawnCli('codex', args, { cwd: req.vaultPath, stdin: renderFullPrompt(req) })

    const onAbort = () => run.child.kill()
    if (signal.aborted) onAbort()
    else signal.addEventListener('abort', onAbort, { once: true })

    /**
     * Codex reports an item's text cumulatively across updated/completed rather
     * than as deltas, so we track what we've already emitted per item id and
     * yield only the new suffix. Without this the reader shows the paragraph
     * again on every update.
     */
    const emitted = new Map<string, number>()
    let sawText = false
    let failed: Chunk | undefined

    try {
      for await (const line of run.lines()) {
        if (signal.aborted) break
        const trimmed = line.trim()
        if (!trimmed.startsWith('{')) continue

        let event: CodexEvent
        try {
          event = JSON.parse(trimmed) as CodexEvent
        } catch {
          continue // Non-JSON noise on stdout is not fatal.
        }

        switch (event.type) {
          case 'item.started':
          case 'item.updated':
          case 'item.completed': {
            const item = event.item
            if (!item?.type) break

            if (item.type === 'agent_message') {
              const id = item.id ?? 'agent_message'
              const full = item.text ?? ''
              const already = emitted.get(id) ?? 0
              if (full.length > already) {
                sawText = true
                yield { type: 'text', text: full.slice(already) }
                emitted.set(id, full.length)
              }
            } else if (event.type === 'item.completed' && item.type !== 'reasoning') {
              const detail = item.command ?? item.path ?? item.query ?? ''
              yield { type: 'tool', name: item.type, summary: summariseTool(item.type, detail) }
            }
            break
          }

          case 'turn.completed': {
            const u = event.usage ?? {}
            yield {
              type: 'usage',
              input: u.input_tokens ?? 0,
              output: u.output_tokens ?? 0,
              cached: u.cached_input_tokens ?? 0,
            }
            break
          }

          case 'error':
          case 'turn.failed': {
            const msg = event.error?.message ?? event.message ?? 'Codex reported an error.'
            failed = {
              type: 'error',
              kind: looksLikeUsageLimit(msg) ? 'usage_limit' : looksLikeAuthFailure(msg) ? 'auth' : 'other',
              message: msg,
            }
            break
          }

          default:
            break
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
          message: stderr || `Codex exited with code ${exitCode}.`,
        }
        return
      }
      if (!sawText) {
        yield { type: 'error', kind: 'other', message: 'Codex returned no prose for this turn.' }
        return
      }

      yield { type: 'done' }
    } finally {
      signal.removeEventListener('abort', onAbort)
      if (run.child.exitCode === null) run.child.kill()
    }
  },
}
