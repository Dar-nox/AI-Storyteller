import { simpleGit, type SimpleGit } from 'simple-git'

/**
 * One git repository per story.
 *
 * This is the second half of branching. Forking the conversation is not enough:
 * if a turn wrote "Frieren dies" into a character note and you branch back to
 * before it, the file must stop saying that. One git branch per app branch gives
 * that for free, plus per-turn diffs and a real undo of world state.
 *
 * Being its own repository also halts the parent-directory config walk that
 * Codex and Antigravity perform, which is one of the story-isolation vectors.
 */

export interface StoryGit {
  init(initialBranch?: string): Promise<void>
  commitAll(message: string): Promise<string | null>
  createBranch(name: string): Promise<void>
  /** Branch from a specific commit — how we fork the world at a past turn. */
  createBranchAt(name: string, startPoint: string): Promise<void>
  checkout(name: string): Promise<void>
  /** Undo: discard the world-file changes a turn made. */
  resetHard(commit: string): Promise<void>
  currentBranch(): Promise<string>
  hasCommits(): Promise<boolean>
  listBranches(): Promise<string[]>
}

export function storyGit(root: string): StoryGit {
  const git: SimpleGit = simpleGit({ baseDir: root })

  async function hasCommits(): Promise<boolean> {
    try {
      await git.revparse(['HEAD'])
      return true
    } catch {
      return false
    }
  }

  return {
    hasCommits,

    async init(initialBranch = 'main') {
      await git.init()
      // Don't inherit the machine's init.defaultBranch — a story created on a
      // box configured for "master" would then fail every checkout of "main".
      // symbolic-ref works on an unborn HEAD, before any commit exists.
      await git.raw(['symbolic-ref', 'HEAD', `refs/heads/${initialBranch}`])
      // Set identity locally so a commit never fails on a machine with no global
      // git config. Local scope means we don't touch the user's own settings.
      await git.addConfig('user.name', 'AI Storyteller', false, 'local')
      await git.addConfig('user.email', 'storyteller@localhost', false, 'local')
      // Keep line endings stable inside story vaults regardless of platform.
      await git.addConfig('core.autocrlf', 'false', false, 'local')
    },

    async commitAll(message: string) {
      await git.add('-A')
      const status = await git.status()
      if (status.staged.length === 0 && (await hasCommits())) return null
      const result = await git.commit(message, undefined, { '--allow-empty': null })
      return result.commit || null
    },

    async createBranch(name: string) {
      await git.checkoutLocalBranch(name)
    },

    async createBranchAt(name: string, startPoint: string) {
      await git.checkoutBranch(name, startPoint)
    },

    async checkout(name: string) {
      await git.checkout(name)
    },

    async resetHard(commit: string) {
      await git.reset(['--hard', commit])
    },

    async currentBranch() {
      const result = await git.branch()
      return result.current
    },

    async listBranches() {
      const result = await git.branchLocal()
      return result.all
    },
  }
}
