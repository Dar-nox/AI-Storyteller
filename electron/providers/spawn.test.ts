import { describe, expect, it } from 'vitest'
import { probeBinary, spawnCli } from './spawn'

/**
 * Argument passing is isolation-critical: the vault path is an argument
 * (`-C <vault>`), and this project itself lives under a path containing a space
 * ("OneDrive - MSFT"). If a path is split on whitespace, a provider ends up with
 * the wrong working directory — which is exactly how one story would read
 * another's files.
 */

async function readAll(lines: AsyncIterable<string>): Promise<string[]> {
  const out: string[] = []
  for await (const line of lines) out.push(line)
  return out
}

describe('spawnCli', () => {
  it('passes arguments containing spaces through intact', async () => {
    const tricky = 'C:/Users/Someone/OneDrive - MSFT/Desktop/My Stories/frieren sequel'
    const run = spawnCli('node', ['-e', 'console.log(process.argv[1])', tricky])
    const lines = await readAll(run.lines())

    expect(lines.join('\n').trim()).toBe(tricky)
  })

  it('passes arguments containing quotes and ampersands intact', async () => {
    // An ampersand would chain a new command if a shell re-parsed our args.
    const tricky = 'a & b "quoted" (paren)'
    const run = spawnCli('node', ['-e', 'console.log(process.argv[1])', tricky])
    const lines = await readAll(run.lines())

    expect(lines.join('\n').trim()).toBe(tricky)
  })

  it('delivers stdin, so prompts never need to be arguments', async () => {
    const prompt = 'Continue the scene.\nFrieren says nothing for a while.'
    const run = spawnCli(
      'node',
      ['-e', 'let d="";process.stdin.on("data",c=>d+=c).on("end",()=>console.log(JSON.stringify(d)))'],
      { stdin: prompt },
    )
    const lines = await readAll(run.lines())

    expect(JSON.parse(lines.join('\n').trim())).toBe(prompt)
  })

  it('captures stderr separately from stdout', async () => {
    const run = spawnCli('node', ['-e', 'console.error("a problem"); console.log("prose")'])
    const lines = await readAll(run.lines())
    await new Promise((r) => run.child.on('close', r))

    expect(lines.join('')).toContain('prose')
    expect(run.stderr()).toContain('a problem')
  })
})

describe('probeBinary', () => {
  it('reports true for an installed binary', async () => {
    expect(await probeBinary('node')).toBe(true)
  })

  it('reports false for a missing binary instead of throwing', async () => {
    expect(await probeBinary('definitely-not-a-real-cli-9f3a2b')).toBe(false)
  })
})
