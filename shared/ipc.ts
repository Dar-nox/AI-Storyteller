import type { Chunk, ProviderId } from './chunk'

/**
 * The renderer's entire view of the main process. Everything that touches the
 * filesystem, a database, or an AI lives on the other side of this.
 */

export const CH = {
  providersStatus: 'providers:status',
  settingsGet: 'settings:get',
  settingsSet: 'settings:set',
  revealStory: 'story:reveal',
  libraryList: 'library:list',
  libraryCreate: 'library:create',
  libraryDelete: 'library:delete',
  libraryAudit: 'library:audit',
  libraryRoot: 'library:root',

  storyOpen: 'story:open',
  storyClose: 'story:close',
  storySnapshot: 'story:snapshot',
  storyGenerate: 'story:generate',
  storyRetry: 'story:retry',
  storyEditPrompt: 'story:editPrompt',
  storyStop: 'story:stop',
  storyUndo: 'story:undo',
  storyFork: 'story:fork',
  storySwitchBranch: 'story:switchBranch',
  storyReadFile: 'story:readFile',
  storyWriteFile: 'story:writeFile',
  storyListNotes: 'story:listNotes',
  storySetInstructions: 'story:setInstructions',
  storyWorldbuild: 'story:worldbuild',
  storyOpenings: 'story:openings',
  storyFinishSetup: 'story:finishSetup',

  /** Push channel: generation chunks. */
  chunk: 'story:chunk',
  /** Push channel: a provider switch happened mid-turn. */
  notice: 'story:notice',
} as const

export interface StoryListEntry {
  root: string
  title: string
  cloth: 'cloth' | 'spine'
  chapterCount: number
  updatedAt: string
}

export interface TurnView {
  id: string
  role: 'user' | 'assistant'
  content: string
  provider: ProviderId | null
  model: string | null
  createdAt: string
  /** Alternatives that exist under the same parent — i.e. previous retries. */
  siblingCount: number
}

export interface BranchView {
  id: string
  name: string
  isCurrent: boolean
  turnCount: number
}

export interface NoteView {
  path: string
  type: string
  summary: string
  triggers: string[]
}

export interface StorySnapshot {
  root: string
  title: string
  cloth: 'cloth' | 'spine'
  turns: TurnView[]
  branches: BranchView[]
  instructions: string
  noteCount: number
  notes: NoteView[]
  /** False until the wizard has been run or deliberately skipped. */
  setupComplete: boolean
}

export interface GenerateArgs {
  prompt: string
  authorsNote?: string
  providerOrder?: ProviderId[]
  model?: string
}

export interface NoticePayload {
  kind: 'provider-switch' | 'archivist' | 'warning'
  message: string
}

export interface ChunkPayload {
  chunk: Chunk
}
