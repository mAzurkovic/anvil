import { expect, test as base } from '@playwright/test'
import { chmod, mkdir, mkdtemp, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { readTerminal } from '../src/main/terminal'
import { isRunning } from './anvil'

const basicPath = '/usr/bin:/bin:/usr/sbin:/sbin'
const shells = [
  { shell: '/bin/zsh', loginFile: '.zprofile' },
  { shell: '/bin/bash', loginFile: '.bash_profile' }
]

const test = base.extend<{ home: string }>({
  home: async ({}, use) => {
    const home = await realpath(await mkdtemp(join(tmpdir(), 'anvil-home-')))
    await use(home)
    await rm(home, { recursive: true })
  }
})

const read = (home: string, shell: string) =>
  readTerminal({ shell, home, locale: 'de-DE', env: { HOME: home, PATH: basicPath, FROM_MAC: 'yes' } })

async function addProgram(file: string, mode = 0o755) {
  await mkdir(dirname(file), { recursive: true })
  await writeFile(file, '#!/bin/sh\n')
  await chmod(file, mode)
}

for (const { shell, loginFile } of shells) {
  test.describe(shell, () => {
    test('gives the variables of the login file', async ({ home }) => {
      await writeFile(join(home, loginFile), `export PATH="/tools:$PATH" TEXT='a=b\n\nc é' EMPTY=\n`)
      const { env, failure } = await read(home, shell)
      expect(failure).toBeUndefined()
      expect(env).toMatchObject({
        FROM_MAC: 'yes',
        TEXT: 'a=b\n\nc é',
        EMPTY: '',
        LANG: 'de_DE.UTF-8',
        TERM: 'xterm-256color',
        PWD: home
      })
      expect(env.PATH!.split(':')).toContain('/tools')
    })

    test('ignores other output, error text and a background process', async ({ home }) => {
      await writeFile(
        join(home, loginFile),
        'printf Welcome; echo NOT_A=variable; echo failed >&2; missing-command\nsleep 300 &\necho $! > "$HOME/background"\nexport FROM_FILE=yes\n'
      )
      const { env, failure } = await read(home, shell)
      const background = Number(await readFile(join(home, 'background'), 'utf8'))
      expect(isRunning(background)).toBe(true)
      process.kill(background)
      expect(failure).toBeUndefined()
      expect(env.FROM_FILE).toBe('yes')
      expect(env).not.toHaveProperty('NOT_A')
    })

    test('does not take an alias or a function for Claude Code', async ({ home }) => {
      await writeFile(join(home, loginFile), 'export PATH=/usr/bin:/bin\nalias claude=/bin/ls\nclaude() { /bin/ls; }\n')
      expect((await read(home, shell)).claude).toBeUndefined()
    })
  })
}

test('keeps the basic environment when the shell stops', async ({ home }) => {
  await writeFile(join(home, '.zprofile'), 'export FROM_FILE=yes\nsleep 5 &\nexit 0\n')
  await addProgram(join(home, '.local/bin/claude'))
  expect(await read(home, '/bin/zsh')).toEqual({
    env: { HOME: home, PATH: basicPath, FROM_MAC: 'yes' },
    claude: join(home, '.local/bin/claude'),
    failure:
      'Anvil could not read the environment of your terminal. The shell stopped with an error. Tools such as npm can be missing.'
  })
})

test('finds Codex and Antigravity in PATH', async ({ home }) => {
  await writeFile(join(home, '.zprofile'), 'export PATH="$HOME/tools:/usr/bin:/bin"\n')
  expect((await read(home, '/bin/zsh')).codex).toBeUndefined()
  expect((await read(home, '/bin/zsh')).antigravity).toBeUndefined()
  await addProgram(join(home, 'tools/codex'))
  await addProgram(join(home, 'tools/agy'))
  expect((await read(home, '/bin/zsh')).codex).toBe(join(home, 'tools/codex'))
  expect((await read(home, '/bin/zsh')).antigravity).toBe(join(home, 'tools/agy'))
})

test('finds the first Claude Code program in PATH, then the one in the home folder', async ({ home }) => {
  await writeFile(
    join(home, '.zprofile'),
    'export PATH="$HOME/folder:$HOME/text:$HOME/link:$HOME/second:/usr/bin:/bin"\n'
  )
  await mkdir(join(home, 'folder/claude'), { recursive: true })
  await addProgram(join(home, 'text/claude'), 0o644)
  await addProgram(join(home, '.local/bin/claude'))
  expect((await read(home, '/bin/zsh')).claude).toBe(join(home, '.local/bin/claude'))
  await addProgram(join(home, 'second/claude'))
  await mkdir(join(home, 'link'))
  await symlink(join(home, 'second/claude'), join(home, 'link/claude'))
  expect((await read(home, '/bin/zsh')).claude).toBe(join(home, 'link/claude'))
})
