import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { createInterface } from 'node:readline'

/**
 * Windows CLI spawning, which is fiddlier than it looks.
 *
 * npm-installed CLIs resolve to `.cmd` shims on Windows, and since Node 20 those
 * cannot be spawned directly — they need a command interpreter. The obvious fix,
 * `shell: true`, concatenates arguments into one string rather than escaping
 * them (Node's DEP0190), so any path containing a space would be split apart —
 * and this project lives under "OneDrive - MSFT".
 *
 * So we invoke `cmd.exe /d /c <bin> <args…>` with an argument array instead.
 * Node escapes each argument individually, and no shell re-parsing happens on
 * our side. Long prompts never travel as arguments at all — they go over stdin.
 */

const isWindows = process.platform === 'win32'

function launch(
  bin: string,
  args: string[],
  opts: { cwd?: string; env?: NodeJS.ProcessEnv; stdio?: 'pipe' | 'ignore' },
) {
  const options = {
    cwd: opts.cwd,
    env: opts.env,
    windowsHide: true,
    ...(opts.stdio ? { stdio: opts.stdio } : {}),
  }
  return isWindows
    ? spawn('cmd.exe', ['/d', '/c', bin, ...args], options)
    : spawn(bin, args, options)
}

export interface CliRun {
  child: ChildProcessWithoutNullStreams
  /** Yields stdout line by line. Providers emit JSONL, so this is the parse unit. */
  lines(): AsyncIterable<string>
  /** Everything written to stderr, for error reporting. */
  stderr(): string
}

export function spawnCli(
  bin: string,
  args: string[],
  opts: { cwd?: string; env?: NodeJS.ProcessEnv; stdin?: string } = {},
): CliRun {
  const child = launch(bin, args, {
    cwd: opts.cwd,
    env: { ...process.env, ...opts.env },
  }) as ChildProcessWithoutNullStreams

  let stderrBuf = ''
  child.stderr.setEncoding('utf8')
  child.stderr.on('data', (d: string) => {
    stderrBuf += d
  })

  if (opts.stdin !== undefined) {
    child.stdin.setDefaultEncoding('utf8')
    child.stdin.write(opts.stdin)
    child.stdin.end()
  } else {
    child.stdin.end()
  }

  return {
    child,
    lines: () => createInterface({ input: child.stdout, crlfDelay: Infinity }),
    stderr: () => stderrBuf,
  }
}

/**
 * Is this CLI installed and runnable? Probed once at startup and cached by the
 * registry — never call this in the generation path.
 */
export async function probeBinary(bin: string, args: string[] = ['--version']): Promise<boolean> {
  return new Promise((resolve) => {
    let settled = false
    const done = (ok: boolean) => {
      if (!settled) {
        settled = true
        resolve(ok)
      }
    }

    try {
      const child = launch(bin, args, { stdio: 'ignore' })
      child.on('error', () => done(false))
      child.on('exit', (code) => done(code === 0))
      // A CLI that hangs on --version is not one we can rely on mid-story.
      setTimeout(() => {
        child.kill()
        done(false)
      }, 10_000)
    } catch {
      done(false)
    }
  })
}
