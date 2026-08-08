/** The preload bridge. The renderer's only route to the filesystem, store, and providers. */
export interface StorytellerApi {
  invoke(channel: string, payload?: unknown): Promise<unknown>
  on(channel: string, listener: (payload: unknown) => void): () => void
}

declare global {
  interface Window {
    storyteller: StorytellerApi
  }
}
