import { contextBridge, ipcRenderer } from 'electron'

/**
 * The only surface the renderer gets. Everything that touches the filesystem,
 * a database, or an AI provider lives in the main process and is reached
 * through here — the renderer never imports a provider SDK.
 */
const api = {
  /** Round-trip commands. Filled in as each phase lands. */
  invoke: (channel: string, payload?: unknown): Promise<unknown> =>
    ipcRenderer.invoke(channel, payload),

  /**
   * Subscribe to a push stream (generation chunks, worldbuilder file events).
   * Returns an unsubscribe function — call it on unmount or the listener leaks
   * across story switches, which is exactly the kind of bleed we're avoiding.
   */
  on: (channel: string, listener: (payload: unknown) => void): (() => void) => {
    const wrapped = (_event: Electron.IpcRendererEvent, payload: unknown) => listener(payload)
    ipcRenderer.on(channel, wrapped)
    return () => ipcRenderer.removeListener(channel, wrapped)
  },
}

contextBridge.exposeInMainWorld('storyteller', api)

export type StorytellerApi = typeof api
