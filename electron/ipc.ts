import { app, ipcMain, shell, type BrowserWindow } from 'electron'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { ProviderId } from '../shared/chunk'
import {
  CH,
  type BranchView,
  type GenerateArgs,
  type StoryListEntry,
  type StorySnapshot,
  type TurnView,
} from '../shared/ipc'
import { installGuides } from './agent/guides'
import {
  buildArchivistRequest,
  buildCompactorRequest,
  buildContinuityRequest,
  buildOpeningsRequest,
  buildTurnRequest,
  buildWorldbuilderRequest,
} from './agent/prompt'
import { generateWithFailover, providerStatuses } from './providers/registry'
import { auditLibraryRoot, createStory, deleteStory, listStories } from './store/library'
import {
  getSettings,
  initSettings,
  roleOptions,
  roleOrder,
  saveSettings,
  type Settings,
} from './store/settings'
import { StoryContext } from './store/storyContext'
import { readNotes, writeIndex } from './store/vault'

/**
 * Exactly one story is open at a time, and switching disposes the previous
 * context. That single-slot design is load-bearing for story isolation: there
 * is never a second database handle or cache alive to read from.
 */
let current: StoryContext | null = null
let inFlight: AbortController | null = null

function libraryRoot(): string {
  return join(app.getPath('documents'), 'AI-Storyteller')
}

function openStory(root: string): StoryContext {
  if (current?.paths.root === root && !current.isDisposed) return current
  current?.dispose()
  current = StoryContext.open(root)
  // Pick up guide improvements without a migration step.
  installGuides(root, ['narration', 'worldbuilding', 'archivist'])
  return current
}

function requireStory(): StoryContext {
  if (!current || current.isDisposed) throw new Error('No story is open')
  return current
}

function snapshot(ctx: StoryContext): StorySnapshot {
  const path = ctx.contextPath()
  const currentBranch = ctx.currentBranch()

  const turns: TurnView[] = path.map((n) => ({
    id: n.id,
    role: n.role,
    content: n.content,
    provider: n.provider,
    model: n.model,
    createdAt: n.createdAt,
    siblingCount: ctx.tree.siblings(n.id).length,
  }))

  const branches: BranchView[] = ctx.branches().map((b) => ({
    id: b.id,
    name: b.name,
    isCurrent: b.id === currentBranch.id,
    turnCount: b.headNodeId ? ctx.tree.pathToRoot(b.headNodeId).length : 0,
  }))

  const meta = ctx.meta()
  const notes = readNotes(ctx.paths.root)

  return {
    root: ctx.paths.root,
    title: meta.title,
    cloth: meta.cloth,
    turns,
    branches,
    instructions: existsSync(ctx.paths.instructions)
      ? readFileSync(ctx.paths.instructions, 'utf8')
      : '',
    noteCount: notes.length,
    notes,
    // Stories predating this flag count as set up only if they have turns, so
    // an in-progress story is never dragged back into the wizard.
    setupComplete: meta.setupComplete ?? path.length > 0,
  }
}

export function registerIpc(getWindow: () => BrowserWindow | null): void {
  initSettings(join(app.getPath('userData'), 'settings.json'))

  const send = (channel: string, payload: unknown) => {
    getWindow()?.webContents.send(channel, payload)
  }
  const notice = (kind: 'provider-switch' | 'archivist' | 'warning', message: string) =>
    send(CH.notice, { kind, message })

  // ── app-level ─────────────────────────────────────────────────────────

  ipcMain.handle(CH.providersStatus, () => providerStatuses(true))
  ipcMain.handle(CH.libraryRoot, () => libraryRoot())
  ipcMain.handle(CH.libraryAudit, () => auditLibraryRoot(libraryRoot()))
  ipcMain.handle(CH.settingsGet, () => getSettings())
  ipcMain.handle(CH.settingsSet, (_e, patch: Partial<Settings>) => saveSettings(patch))

  ipcMain.handle(CH.revealStory, () => {
    const ctx = requireStory()
    void shell.openPath(ctx.paths.root)
    return ctx.paths.root
  })

  // ── library ───────────────────────────────────────────────────────────

  ipcMain.handle(CH.libraryList, (): StoryListEntry[] =>
    listStories(libraryRoot()).map((e) => ({
      root: e.root,
      title: e.meta.title,
      cloth: e.meta.cloth,
      chapterCount: e.chapterCount,
      updatedAt: e.meta.updatedAt,
    })),
  )

  ipcMain.handle(CH.libraryCreate, async (_e, args: { title: string }) => {
    current?.dispose()
    current = await createStory(libraryRoot(), args.title)
    installGuides(current.paths.root, ['narration', 'worldbuilding', 'archivist'])
    return snapshot(current)
  })

  ipcMain.handle(CH.libraryDelete, (_e, args: { root: string }) => {
    if (current?.paths.root === args.root) {
      current.dispose()
      current = null
    }
    deleteStory(args.root)
    return true
  })

  // ── story lifecycle ───────────────────────────────────────────────────

  ipcMain.handle(CH.storyOpen, (_e, args: { root: string }) => snapshot(openStory(args.root)))

  ipcMain.handle(CH.storyClose, () => {
    inFlight?.abort()
    inFlight = null
    current?.dispose()
    current = null
    return true
  })

  ipcMain.handle(CH.storySnapshot, () => snapshot(requireStory()))
  ipcMain.handle(CH.storyListNotes, () => readNotes(requireStory().paths.root))

  ipcMain.handle(CH.storyFinishSetup, () => {
    const ctx = requireStory()
    ctx.updateMeta({ setupComplete: true })
    return snapshot(ctx)
  })

  ipcMain.handle(CH.storyUndo, async () => {
    const ctx = requireStory()
    await ctx.undo()
    return snapshot(ctx)
  })

  ipcMain.handle(CH.storyFork, async (_e, args: { nodeId: string; name?: string }) => {
    const ctx = requireStory()
    await ctx.forkAt(args.nodeId, args.name)
    return snapshot(ctx)
  })

  ipcMain.handle(CH.storySwitchBranch, async (_e, args: { branchId: string }) => {
    const ctx = requireStory()
    await ctx.switchBranch(args.branchId)
    return snapshot(ctx)
  })

  ipcMain.handle(CH.storySetInstructions, (_e, args: { text: string }) => {
    const ctx = requireStory()
    writeFileSync(ctx.paths.instructions, args.text)
    return snapshot(ctx)
  })

  // ── files, confined to the open story ─────────────────────────────────

  const insideStory = (ctx: StoryContext, relative: string): string => {
    const full = join(ctx.paths.root, relative)
    // Same boundary the providers observe: never read or write outside the story.
    if (!full.startsWith(ctx.paths.root)) throw new Error('Path escapes the story folder')
    return full
  }

  ipcMain.handle(CH.storyReadFile, (_e, args: { path: string }) => {
    const ctx = requireStory()
    const full = insideStory(ctx, args.path)
    return existsSync(full) ? readFileSync(full, 'utf8') : ''
  })

  ipcMain.handle(CH.storyWriteFile, (_e, args: { path: string; text: string }) => {
    const ctx = requireStory()
    writeFileSync(insideStory(ctx, args.path), args.text)
    writeIndex(ctx.paths.root)
    return snapshot(ctx)
  })

  // ── setup ─────────────────────────────────────────────────────────────

  ipcMain.handle(
    CH.storyWorldbuild,
    async (_e, args: { seed: string; existingFiction?: boolean }) => {
      const ctx = requireStory()

      inFlight?.abort()
      const controller = new AbortController()
      inFlight = controller

      const req = buildWorldbuilderRequest(ctx, args.seed, {
        ...(args.existingFiction ? { existingFiction: true } : {}),
        ...roleOptions('archivist'),
      })

      for await (const chunk of generateWithFailover(roleOrder('archivist'), req, controller.signal)) {
        // Tool chunks matter most here — they are the file tree filling in,
        // which is the only honest progress indicator for a slow step.
        send(CH.chunk, { chunk })
      }

      inFlight = null
      writeIndex(ctx.paths.root)
      await ctx.git.commitAll('Build world')
      return snapshot(ctx)
    },
  )

  ipcMain.handle(CH.storyOpenings, async () => {
    const ctx = requireStory()
    const controller = new AbortController()
    const req = buildOpeningsRequest(ctx, roleOptions('narrator'))

    let text = ''
    for await (const chunk of generateWithFailover(roleOrder('narrator'), req, controller.signal)) {
      if (chunk.type === 'text') text += chunk.text
    }

    return text
      .split('\n')
      .map((l) => l.replace(/^\s*[-*\d.)\s]+/, '').trim())
      .filter((l) => l.length > 20)
      .slice(0, 3)
  })

  // ── generation ────────────────────────────────────────────────────────

  ipcMain.handle(CH.storyStop, () => {
    inFlight?.abort()
    inFlight = null
    return true
  })

  /**
   * One turn.
   *
   * `recordPrompt` is false for Retry, where the prompt node already exists on
   * the branch we just forked to. Adding another would leave two user turns in a
   * row and quietly change what the narrator was asked.
   */
  async function runTurn(
    ctx: StoryContext,
    prompt: string,
    args: GenerateArgs,
    recordPrompt: boolean,
  ): Promise<StorySnapshot> {
    const settings = getSettings()

    inFlight?.abort()
    const controller = new AbortController()
    inFlight = controller

    if (recordPrompt) ctx.addPrompt(prompt)

    const req = buildTurnRequest(ctx, prompt, {
      chapterWindow: settings.chapterWindow,
      lorebook: settings.features.lorebook,
      ...(args.authorsNote ? { authorsNote: args.authorsNote } : {}),
      ...roleOptions('narrator'),
      ...(args.model ? { model: args.model } : {}),
    })

    let prose = ''
    let served: ProviderId | undefined

    for await (const chunk of generateWithFailover(
      args.providerOrder ?? roleOrder('narrator'),
      req,
      controller.signal,
      {
        onOutcome: (o) => {
          served = o.provider
          if (o.fellBackFrom.length > 0) {
            notice(
              'provider-switch',
              `${o.fellBackFrom.map((f) => f.provider).join(', ')} unavailable — continued on ${o.provider}.`,
            )
          }
        },
      },
    )) {
      if (chunk.type === 'text') prose += chunk.text
      send(CH.chunk, { chunk })
    }

    inFlight = null

    if (!prose.trim()) {
      // Nothing was written. Drop the dangling prompt so the tree stays clean —
      // but only if we were the ones who added it.
      if (recordPrompt) await ctx.undo()
      return snapshot(ctx)
    }

    await ctx.addProse(prose.trim(), {
      ...(served ? { provider: served } : {}),
      ...(req.model ? { model: req.model } : {}),
    })

    // Background upkeep. None of it may block the next Continue.
    void afterTurn(ctx, prose.trim(), notice)

    return snapshot(ctx)
  }

  ipcMain.handle(CH.storyGenerate, (_e, args: GenerateArgs) =>
    runTurn(requireStory(), args.prompt, args, true),
  )

  /**
   * Retry: fork just before a chapter, then rewrite it from the SAME prompt.
   * Both versions survive as siblings — neither overwrites the other.
   */
  ipcMain.handle(CH.storyRetry, async (_e, args: { nodeId: string }) => {
    const ctx = requireStory()
    await ctx.forkAt(args.nodeId, 'Retry')

    const head = ctx.currentBranch().headNodeId
    const promptNode = head ? ctx.tree.get(head) : undefined
    if (!promptNode || promptNode.role !== 'user') {
      throw new Error('Nothing to retry from — that chapter has no prompt above it.')
    }

    return runTurn(ctx, promptNode.content, { prompt: promptNode.content }, false)
  })

  /**
   * Edit a past prompt: fork above it and ask something different. The original
   * continuation stays on its own branch, reachable and unchanged.
   */
  ipcMain.handle(CH.storyEditPrompt, async (_e, args: { nodeId: string; prompt: string }) => {
    const ctx = requireStory()
    const node = ctx.tree.get(args.nodeId)
    if (!node || node.role !== 'user') throw new Error('That is not a prompt.')

    await ctx.forkAt(args.nodeId, `Edit: ${args.prompt.slice(0, 24)}`)
    return runTurn(ctx, args.prompt, { prompt: args.prompt }, true)
  })
}

/**
 * Everything that happens after a chapter is accepted: update the codex, fold
 * older chapters into the summary, and optionally check continuity.
 *
 * All of it is best-effort and reported rather than thrown. An out-of-date
 * codex is recoverable; a Continue button that hangs because bookkeeping failed
 * is not.
 */
async function afterTurn(
  ctx: StoryContext,
  chapter: string,
  notice: (kind: 'provider-switch' | 'archivist' | 'warning', message: string) => void,
): Promise<void> {
  const settings = getSettings()

  if (settings.features.archivist) {
    try {
      const controller = new AbortController()
      const req = buildArchivistRequest(ctx, chapter, roleOptions('archivist'))
      let failure: string | undefined
      for await (const chunk of generateWithFailover(roleOrder('archivist'), req, controller.signal)) {
        if (chunk.type === 'error') failure = chunk.message
      }
      if (failure) notice('archivist', `Codex not updated: ${failure}`)
      else {
        writeIndex(ctx.paths.root)
        await ctx.git.commitAll('Update codex')
        notice('archivist', 'Codex updated.')
      }
    } catch (err) {
      notice('archivist', `Codex not updated: ${message(err)}`)
    }
  }

  if (settings.features.compaction) {
    try {
      await compactIfNeeded(ctx, settings.features.compactionThreshold, settings.chapterWindow, notice)
    } catch (err) {
      notice('warning', `Summary not updated: ${message(err)}`)
    }
  }

  if (settings.features.continuity) {
    try {
      const controller = new AbortController()
      const req = buildContinuityRequest(ctx, chapter, roleOptions('archivist'))
      let report = ''
      for await (const chunk of generateWithFailover(roleOrder('archivist'), req, controller.signal)) {
        if (chunk.type === 'text') report += chunk.text
      }
      const trimmed = report.trim()
      if (trimmed && !/^ok\b/i.test(trimmed)) notice('warning', `Continuity: ${trimmed.slice(0, 400)}`)
    } catch {
      // A failed check is not worth interrupting the reader over.
    }
  }
}

/**
 * Fold chapters older than the quoted window into state/arc-summary.md.
 *
 * Without this, a long story either grows context without bound or silently
 * forgets its own first act. Only chapters that have already scrolled out of the
 * verbatim window are folded in, so nothing currently in context is summarised
 * twice.
 */
async function compactIfNeeded(
  ctx: StoryContext,
  threshold: number,
  window: number,
  notice: (kind: 'provider-switch' | 'archivist' | 'warning', message: string) => void,
): Promise<void> {
  const prose = ctx.contextPath().filter((n) => n.role === 'assistant')
  if (prose.length < threshold) return

  // Keyed per branch. arc-summary.md is branch-versioned via git, so a global
  // pointer would mean switching to a shorter branch left its summary stale
  // while believing those chapters were already folded in — silently dropping
  // the early plot out of context.
  const key = `compacted_through:${ctx.currentBranch().id}`
  const alreadyFolded = Number(ctx.tree.getMeta(key) ?? '0')
  const foldUpTo = prose.length - window
  if (foldUpTo <= alreadyFolded) return

  const chapters = prose.slice(alreadyFolded, foldUpTo).map((n) => n.content)
  if (chapters.length === 0) return

  const controller = new AbortController()
  const req = buildCompactorRequest(ctx, chapters, roleOptions('compactor'))

  let summary = ''
  for await (const chunk of generateWithFailover(roleOrder('compactor'), req, controller.signal)) {
    if (chunk.type === 'text') summary += chunk.text
  }

  if (summary.trim().length < 40) return // don't overwrite a good summary with a bad one

  writeFileSync(ctx.paths.arcSummary, `# Arc summary\n\n${summary.trim()}\n`)
  ctx.tree.setMeta(key, String(foldUpTo))
  await ctx.git.commitAll('Compact earlier chapters')
  notice('archivist', `Folded ${chapters.length} earlier chapters into the summary.`)
}

function message(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}
