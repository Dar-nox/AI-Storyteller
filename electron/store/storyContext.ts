import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import type { ProviderId } from '../../shared/chunk'
import { storyGit, type StoryGit } from './git'
import { slugify, storyPaths, type StoryPaths } from './paths'
import { StoryTree, type Branch, type StoryNode } from './tree'
import { materialiseChapters, scaffoldVault, writeIndex } from './vault'

/**
 * Everything one open story owns: its database, its git repo, its paths.
 *
 * Nothing here is global and nothing is shared between stories. Opening
 * constructs a context; closing disposes it. That is what makes cross-story
 * bleed structurally impossible rather than something to remember — see
 * docs/architecture.md for the full leak-vector table.
 */

export interface StoryMeta {
  id: string
  title: string
  cloth: 'cloth' | 'spine'
  createdAt: string
  updatedAt: string
  /**
   * Whether the setup wizard has been run (or deliberately skipped).
   *
   * An explicit flag, not inferred from whether the vault looks empty: the
   * scaffold seeds files of its own, so "has notes" is not the same question as
   * "has been set up", and guessing sent people straight past the wizard.
   */
  setupComplete: boolean
}

const MAIN_BRANCH = 'main'

export class StoryContext {
  readonly paths: StoryPaths
  readonly tree: StoryTree
  readonly git: StoryGit
  private disposed = false

  private constructor(root: string) {
    this.paths = storyPaths(root)
    this.tree = new StoryTree(this.paths.db)
    this.git = storyGit(root)
  }

  static async create(root: string, title: string): Promise<StoryContext> {
    scaffoldVault(root)
    const ctx = new StoryContext(root)

    const meta: StoryMeta = {
      id: randomUUID(),
      title,
      cloth: 'cloth',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      setupComplete: false,
    }
    writeFileSync(ctx.paths.meta, `${JSON.stringify(meta, null, 2)}\n`)

    await ctx.git.init(MAIN_BRANCH)
    await ctx.git.commitAll('Bind story')

    const branch = ctx.tree.createBranch({ name: 'Main', headNodeId: null, gitBranch: MAIN_BRANCH })
    ctx.tree.setMeta('current_branch_id', branch.id)

    return ctx
  }

  static open(root: string): StoryContext {
    if (!existsSync(storyPaths(root).db)) {
      throw new Error(`Not a story folder: ${root}`)
    }
    return new StoryContext(root)
  }

  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    this.tree.close()
  }

  get isDisposed(): boolean {
    return this.disposed
  }

  private assertLive(): void {
    if (this.disposed) throw new Error('StoryContext has been disposed')
  }

  // ── metadata ──────────────────────────────────────────────────────────

  meta(): StoryMeta {
    this.assertLive()
    return JSON.parse(readFileSync(this.paths.meta, 'utf8')) as StoryMeta
  }

  updateMeta(patch: Partial<StoryMeta>): StoryMeta {
    const next = { ...this.meta(), ...patch, updatedAt: new Date().toISOString() }
    writeFileSync(this.paths.meta, `${JSON.stringify(next, null, 2)}\n`)
    return next
  }

  // ── branches ──────────────────────────────────────────────────────────

  currentBranch(): Branch {
    this.assertLive()
    const id = this.tree.getMeta('current_branch_id')
    const branch = id ? this.tree.getBranch(id) : undefined
    if (!branch) throw new Error('Story has no current branch')
    return branch
  }

  branches(): Branch[] {
    this.assertLive()
    return this.tree.branches()
  }

  /** Root-first conversation path for the current branch. Context comes from here. */
  contextPath(): StoryNode[] {
    this.assertLive()
    const head = this.currentBranch().headNodeId
    return head ? this.tree.pathToRoot(head) : []
  }

  async switchBranch(branchId: string): Promise<Branch> {
    this.assertLive()
    const branch = this.tree.getBranch(branchId)
    if (!branch) throw new Error(`No such branch: ${branchId}`)

    await this.git.checkout(branch.gitBranch)
    this.tree.setMeta('current_branch_id', branch.id)
    this.rematerialise(branch)
    return branch
  }

  /** Chapters are a projection of the tree, so they are rewritten on every switch. */
  private rematerialise(branch: Branch): void {
    const path = branch.headNodeId ? this.tree.pathToRoot(branch.headNodeId) : []
    materialiseChapters(this.paths.root, path)
  }

  // ── turns ─────────────────────────────────────────────────────────────

  /** The prompt half of a turn ("Continue", or something the reader typed). */
  addPrompt(content: string): StoryNode {
    this.assertLive()
    const branch = this.currentBranch()
    const node = this.tree.append({ parentId: branch.headNodeId, role: 'user', content })
    this.tree.setHead(branch.id, node.id)
    return node
  }

  /**
   * The prose half. Commits the world files the archivist touched together with
   * the chapter projection, and records the commit on the node so a future
   * branch can fork the world at exactly this point.
   */
  async addProse(
    content: string,
    opts: { provider?: ProviderId; model?: string; title?: string } = {},
  ): Promise<StoryNode> {
    this.assertLive()
    const branch = this.currentBranch()
    const node = this.tree.append({
      parentId: branch.headNodeId,
      role: 'assistant',
      content,
      provider: opts.provider ?? null,
      model: opts.model ?? null,
      ...(opts.title ? { meta: { title: opts.title } } : {}),
    })
    this.tree.setHead(branch.id, node.id)

    writeIndex(this.paths.root)
    this.rematerialise({ ...branch, headNodeId: node.id })

    const sha = await this.git.commitAll(`Chapter: ${opts.title ?? 'untitled'}`)
    if (sha) this.tree.setMeta(`commit:${node.id}`, sha)

    this.updateMeta({})
    return this.tree.get(node.id)!
  }

  /** The commit that captured the world as of this node. Used to fork the world. */
  commitFor(nodeId: string): string | undefined {
    return this.tree.getMeta(`commit:${nodeId}`)
  }

  /**
   * Step back one turn. The node is kept — it stays reachable through the branch
   * tree — but the world files it changed are discarded, which is what "undo"
   * has to mean when a turn can edit the codex.
   */
  async undo(): Promise<StoryNode | null> {
    this.assertLive()
    const branch = this.currentBranch()
    if (!branch.headNodeId) return null

    const head = this.tree.get(branch.headNodeId)
    if (!head) return null

    const parentId = head.parentId
    this.tree.setHead(branch.id, parentId)

    if (parentId) {
      const sha = this.commitFor(parentId)
      if (sha) await this.git.resetHard(sha)
      this.rematerialise({ ...branch, headNodeId: parentId })
    }

    return parentId ? (this.tree.get(parentId) ?? null) : null
  }

  /**
   * Fork at a node, producing a new branch whose head is that node's PARENT.
   *
   * This is what both "edit a past prompt" and "retry" reduce to: rewind to just
   * before the node, on a branch of their own, so the original is untouched. The
   * git branch starts from the parent's commit, so the world rewinds with the
   * conversation.
   */
  async forkAt(nodeId: string, branchName?: string): Promise<Branch> {
    this.assertLive()
    const node = this.tree.get(nodeId)
    if (!node) throw new Error(`No such node: ${nodeId}`)

    const parentId = node.parentId
    const name = branchName ?? `From ${new Date().toLocaleString()}`
    const gitBranch = `story/${slugify(name, 'branch')}-${randomUUID().slice(0, 8)}`

    const startPoint = parentId ? this.commitFor(parentId) : undefined
    if (startPoint) await this.git.createBranchAt(gitBranch, startPoint)
    else await this.git.createBranch(gitBranch)

    const branch = this.tree.createBranch({ name, headNodeId: parentId, gitBranch })
    this.tree.setMeta('current_branch_id', branch.id)
    this.rematerialise(branch)
    return branch
  }
}
