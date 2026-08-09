import type { Chunk, ProviderId } from '@shared/chunk'
import {
  CH,
  type GenerateArgs,
  type NoticePayload,
  type StoryListEntry,
  type StorySnapshot,
} from '@shared/ipc'

/** Typed wrapper over the preload bridge. The renderer touches nothing else. */
const bridge = window.storyteller

const call = <T,>(channel: string, payload?: unknown): Promise<T> =>
  bridge.invoke(channel, payload) as Promise<T>

export interface ProviderStatus {
  id: ProviderId
  displayName: string
  available: boolean
}

export const api = {
  providers: () => call<ProviderStatus[]>(CH.providersStatus),
  libraryRoot: () => call<string>(CH.libraryRoot),
  libraryAudit: () => call<string[]>(CH.libraryAudit),

  listStories: () => call<StoryListEntry[]>(CH.libraryList),
  createStory: (title: string) => call<StorySnapshot>(CH.libraryCreate, { title }),
  deleteStory: (root: string) => call<boolean>(CH.libraryDelete, { root }),

  openStory: (root: string) => call<StorySnapshot>(CH.storyOpen, { root }),
  closeStory: () => call<boolean>(CH.storyClose),
  snapshot: () => call<StorySnapshot>(CH.storySnapshot),

  generate: (args: GenerateArgs) => call<StorySnapshot>(CH.storyGenerate, args),
  stop: () => call<boolean>(CH.storyStop),
  undo: () => call<StorySnapshot>(CH.storyUndo),
  fork: (nodeId: string, name?: string) => call<StorySnapshot>(CH.storyFork, { nodeId, name }),
  switchBranch: (branchId: string) => call<StorySnapshot>(CH.storySwitchBranch, { branchId }),

  worldbuild: (seed: string, existingFiction: boolean) =>
    call<StorySnapshot>(CH.storyWorldbuild, { seed, existingFiction }),
  openings: () => call<string[]>(CH.storyOpenings),
  finishSetup: () => call<StorySnapshot>(CH.storyFinishSetup),

  setInstructions: (text: string) => call<StorySnapshot>(CH.storySetInstructions, { text }),
  readFile: (path: string) => call<string>(CH.storyReadFile, { path }),
  writeFile: (path: string, text: string) => call<boolean>(CH.storyWriteFile, { path, text }),

  onChunk: (fn: (chunk: Chunk) => void) =>
    bridge.on(CH.chunk, (p) => fn((p as { chunk: Chunk }).chunk)),
  onNotice: (fn: (n: NoticePayload) => void) =>
    bridge.on(CH.notice, (p) => fn(p as NoticePayload)),
}
