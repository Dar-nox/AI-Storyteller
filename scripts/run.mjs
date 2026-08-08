import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

/**
 * Thin wrapper around electron-vite.
 *
 * VS Code's extension host exports ELECTRON_RUN_AS_NODE=1, and any terminal
 * launched from it inherits that. It makes electron.exe behave as plain Node,
 * so `electron-vite dev` starts, prints nothing useful, and never opens a
 * window. Stripping the variable here means the app runs the same whether you
 * start it from VS Code's terminal or a standalone one.
 */
const root = dirname(dirname(fileURLToPath(import.meta.url)))
const cli = join(root, 'node_modules', 'electron-vite', 'bin', 'electron-vite.js')

const env = { ...process.env }
delete env.ELECTRON_RUN_AS_NODE

const child = spawn(process.execPath, [cli, ...process.argv.slice(2)], {
  cwd: root,
  stdio: 'inherit',
  env,
})

child.on('exit', (code, signal) => {
  if (signal) process.kill(process.pid, signal)
  else process.exit(code ?? 0)
})
