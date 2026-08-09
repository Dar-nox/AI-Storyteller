import { app, ipcMain, type BrowserWindow } from 'electron'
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
import {
  buildArchivistRequest,
  buildOpeningsRequest,
  buildTurnRequest,
  buildWorldbuilderRequest,
} from './agent/prompt'
import { installGuides } from './agent/guides'
import { generateWithFailover, providerStatuses } from './providers/registry'
import { auditLibraryRoot, createStory, deleteStory, listStories } from './store/library'
import { StoryContext } from './store/storyContext'
import { readNotes, writeIndex } from './store/vault'

/**
 * Exactly one story is open at a time, and switching disposes the previous
 * context. That single-slot design is a load-bearing part of story isolation:
 * there is never a second database handle or cache alive to read from.
 */
let current: StoryContext | null = null
let inFlight: AbortController | null = null

const DEFAULT_ORDER: ProviderId[] = ['claude', 'codex', 'antigravity']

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
    // Stories created before this flag existed default to "set up", so an
    // in-progress story never gets dragged back into the wizard.
    setupComplete: meta.setupComplete ?? path.length > 0,
  }
}

export function registerIpc(getWindow: () => BrowserWindow | null): void {
  const send = (channel: string, payload: unknown) => {
    getWindow()?.webContents.send(channel, payload)
  }

  ipcMain.handle(CH.providersStatus, () => providerStatuses(true))
  ipcMain.handle(CH.libraryRoot, () => libraryRoot())
  ipcMain.handle(CH.libraryAudit, () => auditLibraryRoot(libraryRoot()))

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

  ipcMain.handle(CH.storyOpen, (_e, args: { root: string }) => snapshot(openStory(args.root)))

  ipcMain.handle(CH.storyClose, () => {
    current?.dispose()
    current = null
    return true
  })

  ipcMain.handle(CH.storySnapshot, () => snapshot(requireStory()))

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

  ipcMain.handle(CH.storyListNotes, () => readNotes(requireStory().paths.root))

  ipcMain.handle(CH.storyReadFile, (_e, args: { path: string }) => {
    const ctx = requireStory()
    const full = join(ctx.paths.root, args.path)
    // Never read outside the story — the same boundary the providers observe.
    if (!full.startsWith(ctx.paths.root)) throw new Error('Path escapes the story folder')
    return existsSync(full) ? readFileSync(full, 'utf8') : ''
  })

  ipcMain.handle(CH.storyWriteFile, (_e, args: { path: string; text: string }) => {
    const ctx = requireStory()
    const full = join(ctx.paths.root, args.path)
    if (!full.startsWith(ctx.paths.root)) throw new Error('Path escapes the story folder')
    writeFileSync(full, args.text)
    writeIndex(ctx.paths.root)
    return true
  })

  ipcMain.handle(
    CH.storyWorldbuild,
    async (_e, args: { seed: string; existingFiction?: boolean }) => {
      const ctx = requireStory()

      inFlight?.abort()
      const controller = new AbortController()
      inFlight = controller

      const req = buildWorldbuilderRequest(ctx, args.seed, {
        ...(args.existingFiction ? { existingFiction: true } : {}),
      })

      for await (const chunk of generateWithFailover(DEFAULT_ORDER, req, controller.signal)) {
        // Tool chunks are the interesting ones here — they're the file tree
        // filling in, which is what the wizard shows while it waits.
        send(CH.chunk, { chunk })
      }

      inFlight = null
      writeIndex(ctx.paths.root)
      await ctx.git.commitAll('Build world')
      return snapshot(ctx)
    },
  )

  ipcMain.handle(CH.storyFinishSetup, () => {
    const ctx = requireStory()
    ctx.updateMeta({ setupComplete: true })
    return snapshot(ctx)
  })

  ipcMain.handle(CH.storyOpenings, async () => {
    const ctx = requireStory()
    const controller = new AbortController()
    const req = buildOpeningsRequest(ctx)

    let text = ''
    for await (const chunk of generateWithFailover(DEFAULT_ORDER, req, controller.signal)) {
      if (chunk.type === 'text') text += chunk.text
    }

    return text
      .split('\n')
      .map((l) => l.replace(/^\s*[-*\d.)\s]+/, '').trim())
      .filter((l) => l.length > 20)
      .slice(0, 3)
  })

  ipcMain.handle(CH.storyStop, () => {
    inFlight?.abort()
    inFlight = null
    return true
  })

  ipcMain.handle(CH.storyGenerate, async (_e, args: GenerateArgs) => {
    const ctx = requireStory()

    inFlight?.abort()
    const controller = new AbortController()
    inFlight = controller

    ctx.addPrompt(args.prompt)

    const req = buildTurnRequest(ctx, args.prompt, {
      ...(args.authorsNote ? { authorsNote: args.authorsNote } : {}),
      ...(args.model ? { model: args.model } : {}),
    })

    let prose = ''
    let served: ProviderId | undefined

    for await (const chunk of generateWithFailover(
      args.providerOrder ?? DEFAULT_ORDER,
      req,
      controller.signal,
      {
        onOutcome: (o) => {
          served = o.provider
          if (o.fellBackFrom.length > 0) {
            send(CH.notice, {
              kind: 'provider-switch',
              message: `${o.fellBackFrom.map((f) => f.provider).join(', ')} unavailable — continued on ${o.provider}.`,
            })
          }
        },
      },
    )) {
      if (chunk.type === 'text') prose += chunk.text
      send(CH.chunk, { chunk })
    }

    inFlight = null

    if (!prose.trim()) {
      // Nothing was written: drop the dangling prompt so the tree stays clean.
      await ctx.undo()
      return snapshot(ctx)
    }

    await ctx.addProse(prose.trim(), {
      ...(served ? { provider: served } : {}),
      ...(args.model ? { model: args.model } : {}),
    })

    void runArchivist(ctx, prose.trim(), send)

    return snapshot(ctx)
  })
}

/**
 * The archivist runs after the turn is accepted, in the background. Failures are
 * reported but never block the story — an out-of-date codex is recoverable, a
 * blocked Continue button is not.
 */
async function runArchivist(
  ctx: StoryContext,
  chapter: string,
  send: (channel: string, payload: unknown) => void,
): Promise<void> {
  try {
    const controller = new AbortController()
    const req = buildArchivistRequest(ctx, chapter)
    for await (const chunk of generateWithFailover(DEFAULT_ORDER, req, controller.signal)) {
      if (chunk.type === 'error') {
        send(CH.notice, { kind: 'archivist', message: `Codex not updated: ${chunk.message}` })
        return
      }
    }
    writeIndex(ctx.paths.root)
    send(CH.notice, { kind: 'archivist', message: 'Codex updated.' })
  } catch (err) {
    send(CH.notice, {
      kind: 'archivist',
      message: `Codex not updated: ${err instanceof Error ? err.message : String(err)}`,
    })
  }
}
