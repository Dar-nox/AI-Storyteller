import { query, USAGE_LIMIT_ERROR_PREFIXES } from '@anthropic-ai/claude-agent-sdk'
import type { Chunk, GenerateRequest, Provider } from '../../shared/chunk'
import { renderMessages, looksLikeAuthFailure, looksLikeUsageLimit, summariseTool } from './render'
import { probeBinary } from './spawn'

const READ_ONLY_TOOLS = ['Read', 'Glob', 'Grep']
const WRITE_TOOLS = [...READ_ONLY_TOOLS, 'Write', 'Edit']

/** The SDK's own list, plus our cross-vendor patterns. */
function isUsageLimit(message: string): boolean {
  return (
    USAGE_LIMIT_ERROR_PREFIXES.some((p: string) => message.includes(p)) || looksLikeUsageLimit(message)
  )
}

let availability: Promise<boolean> | undefined

export const claudeProvider: Provider = {
  id: 'claude',
  displayName: 'Claude Code',
  capabilities: { fileTools: true, promptCaching: true, reportsUsage: true, enforcesReadOnly: true },

  available() {
    availability ??= probeBinary('claude')
    return availability
  },

  async *generate(req: GenerateRequest, signal: AbortSignal): AsyncIterable<Chunk> {
    const controller = new AbortController()
    if (signal.aborted) controller.abort()
    else signal.addEventListener('abort', () => controller.abort(), { once: true })

    let sawText = false

    try {
      const stream = query({
        prompt: renderMessages(req.messages),
        options: {
          // Always the story vault. This is what stops one story's file tools
          // reaching another's. See docs/architecture.md.
          cwd: req.vaultPath,
          systemPrompt: req.system,
          // The host's personal ~/.claude config must never colour a story.
          settingSources: [],
          allowedTools: req.readOnly ? READ_ONLY_TOOLS : WRITE_TOOLS,
          permissionMode: req.readOnly ? 'bypassPermissions' : 'acceptEdits',
          includePartialMessages: true,
          // We own history in our own node tree; SDK sessions would tie
          // branching to one vendor.
          persistSession: false,
          ...(req.model ? { model: req.model } : {}),
          ...(req.effort ? { effort: req.effort } : {}),
          ...(req.thinking ? { thinking: { type: req.thinking } } : {}),
          abortController: controller,
        },
      })

      for await (const message of stream) {
        if (signal.aborted) break

        switch (message.type) {
          case 'stream_event': {
            // Token-level prose. The only path that reaches the reader column.
            const event = message.event
            if (
              event.type === 'content_block_delta' &&
              'delta' in event &&
              event.delta.type === 'text_delta'
            ) {
              sawText = true
              yield { type: 'text', text: event.delta.text }
            }
            break
          }

          case 'assistant': {
            // Text already arrived as deltas above; take only tool calls here so
            // nothing is emitted twice.
            for (const block of message.message.content) {
              if (block.type === 'tool_use') {
                const input = block.input as Record<string, unknown> | undefined
                const detail =
                  typeof input?.['file_path'] === 'string'
                    ? String(input['file_path'])
                    : typeof input?.['pattern'] === 'string'
                      ? String(input['pattern'])
                      : ''
                yield { type: 'tool', name: block.name, summary: summariseTool(block.name, detail) }
              }
            }
            break
          }

          case 'result': {
            // modelUsage covers the whole query pipeline (main loop, subagents,
            // compaction), which is the right basis for the meter. It is
            // cumulative across turns, so the latest result carries the total.
            let input = 0
            let output = 0
            let cached = 0
            for (const usage of Object.values(message.modelUsage ?? {})) {
              input += usage.inputTokens
              output += usage.outputTokens
              cached += usage.cacheReadInputTokens
            }
            yield { type: 'usage', input, output, cached }

            if (message.subtype !== 'success') {
              const detail = 'result' in message ? String(message.result ?? '') : message.subtype
              yield {
                type: 'error',
                kind: isUsageLimit(detail) ? 'usage_limit' : 'other',
                message: detail || `Claude ended with ${message.subtype}`,
              }
              return
            }
            break
          }

          default:
            break
        }
      }

      if (signal.aborted) {
        yield { type: 'error', kind: 'aborted', message: 'Generation stopped.' }
        return
      }

      if (!sawText) {
        yield { type: 'error', kind: 'other', message: 'Claude returned no prose for this turn.' }
        return
      }

      yield { type: 'done' }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      if (signal.aborted) {
        yield { type: 'error', kind: 'aborted', message: 'Generation stopped.' }
        return
      }
      yield {
        type: 'error',
        kind: isUsageLimit(msg) ? 'usage_limit' : looksLikeAuthFailure(msg) ? 'auth' : 'other',
        message: msg,
      }
    }
  },
}
