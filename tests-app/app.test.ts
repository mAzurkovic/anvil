import { _electron, type ElectronApplication, type Page } from '@playwright/test'
import { execFile } from 'node:child_process'
import { access, chmod, mkdir, mkdtemp, readFile, readdir, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { promisify } from 'node:util'
import {
  confirmClose,
  expect,
  isRunning,
  quitForShutdown,
  selectFolder,
  sendPrompt,
  startConversation,
  test as base
} from '../tests/anvil'

const run = promisify(execFile)
const app = resolve(__dirname, '../dist/Anvil.app')
const fakeClaude = resolve(__dirname, '../tests/fake-claude.mjs')
const waitForFile = 'while [ ! -e "$HOME/ready" ]; do sleep 0.1; done\n'

const test = base.extend<
  { home: string; profile: string; claudeFolder: string | null; visible: boolean },
  { hiddenApp: string }
>({
  hiddenApp: [
    async ({}, use) => {
      const folder = await realpath(await mkdtemp(join(tmpdir(), 'anvil-hidden-')))
      const copy = join(folder, 'Anvil.app')
      const code = join(copy, 'Contents/Resources/app')
      await run('cp', ['-Rc', app, copy])
      await run('cp', [resolve(__dirname, '../tests/hidden.cjs'), code])
      await writeFile(join(code, 'start.cjs'), "require('./hidden.cjs')\nrequire('./out/main/index.js')\n")
      await run('plutil', ['-replace', 'main', '-string', 'start.cjs', join(code, 'package.json')])
      await run('codesign', ['--force', '--deep', '--sign', '-', copy])
      await use(copy)
      await rm(folder, { recursive: true })
    },
    { scope: 'worker' }
  ],
  profile: '',
  claudeFolder: 'tools',
  visible: false,
  home: async ({ claudePort, claudeFolder, profile }, use) => {
    const home = await realpath(await mkdtemp(join(tmpdir(), 'anvil-home-')))
    if (claudeFolder) {
      const file = join(home, claudeFolder, 'claude')
      await mkdir(join(home, claudeFolder), { recursive: true })
      await writeFile(
        file,
        `#!/bin/sh\nexport FAKE_CLAUDE_PORT=${claudePort}\nexec '${process.execPath}' '${fakeClaude}' "$@"\n`
      )
      await chmod(file, 0o755)
    }
    for (const name of ['.zprofile', '.bash_profile']) {
      await writeFile(
        join(home, name),
        `${profile}export PATH="$HOME/tools:$PATH" FROM_SHELL_FILE=yes\n`
      )
    }
    await use(home)
    await rm(home, { recursive: true })
  },
  anvil: async ({ home, visible, hiddenApp }, use) => {
    const anvil = await _electron.launch({
      executablePath: join(__dirname, 'open.sh'),
      args: [`--user-data-dir=${home}/data`],
      env: {
        ...(process.env as Record<string, string>),
        TEST_HOME: home,
        APP: visible ? app : hiddenApp,
        OPEN_FLAGS: visible ? '' : '-g'
      }
    })
    await anvil.firstWindow()
    const pid = await anvil.evaluate(() => process.pid)
    await use(anvil)
    if (isRunning(pid)) await quitForShutdown(anvil)
    await expect.poll(() => isRunning(pid)).toBe(false)
  }
})

const openAgain = (home: string, file = app) =>
  run('open', ['-n', '-W', file, '--args', `--user-data-dir=${home}/data`])

async function countCopies(home: string) {
  const { stdout } = await run('ps', ['-axww', '-o', 'command'])
  return stdout
    .split('\n')
    .filter((command) => /^\S+\/MacOS\/Anvil /.test(command) && command.includes(`${home}/data`)).length
}

const windowState = (anvil: ElectronApplication) =>
  anvil.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows().map((window) => ({
      visible: window.isVisible(),
      minimized: window.isMinimized(),
      focused: window.isFocused()
    }))
  )

async function typeAndSend(page: Page, text: string) {
  await page.getByLabel('Message').fill(text)
  await page.getByLabel('Message').press('Enter')
}

test('has the name and version of Anvil, a valid signature and no Claude Code', async ({ anvil }) => {
  const { version } = require('../package.json')
  expect(await anvil.evaluate(({ app }) => [app.name, app.getVersion()])).toEqual(['Anvil', version])
  expect(await anvil.evaluate(({ Menu }) => Menu.getApplicationMenu()!.items[0].label)).toBe('Anvil')
  await run('codesign', ['--verify', '--deep', '--strict', app])
  const { stdout } = await run('plutil', ['-p', join(app, 'Contents/Info.plist')])
  expect(stdout).not.toContain('LSBackgroundOnly')
  const files = await readdir(app, { recursive: true })
  expect(files.filter((file) => /\/claude$|claude-agent-sdk|hidden\.cjs$|start\.cjs$/.test(file))).toEqual([])
})

test('gives the agent the environment of the terminal', async ({ anvil, page, claude, folder }) => {
  await startConversation(anvil, page, claude, folder)
  expect(await anvil.evaluate(() => 'FROM_SHELL_FILE' in process.env)).toBe(false)
  expect(claude.starts[0].variables).toEqual(expect.arrayContaining(['FROM_SHELL_FILE', 'LANG', 'TERM']))
  claude.answer('Hi')
  await expect(page.locator('.answer')).toHaveText('Hi')
  await expect(page.getByRole('alert')).toHaveCount(0)
})

test.describe('while the shell is slow', () => {
  test.use({ profile: waitForFile })

  test('keeps an early prompt until the environment is ready', async ({ anvil, page, claude, folder, home }) => {
    await selectFolder(anvil, page, folder)
    await typeAndSend(page, 'Hello')
    await expect(page.getByRole('status')).toHaveText('Working')
    expect(claude.starts).toEqual([])
    await writeFile(join(home, 'ready'), '')
    await expect.poll(() => claude.prompts.map(({ text }) => text)).toEqual(['Hello'])
    expect(claude.starts[0].variables).toContain('FROM_SHELL_FILE')
  })

  test('stops a prompt that waits, and sends only the next one', async ({ anvil, page, claude, folder, home }) => {
    await selectFolder(anvil, page, folder)
    await typeAndSend(page, 'First')
    await page.getByRole('button', { name: 'Stop' }).click()
    await expect(page.getByRole('status')).toHaveCount(0)
    await expect(page.locator('.prompt')).toHaveText('First')
    await typeAndSend(page, 'Second')
    await expect(page.getByRole('status')).toHaveText('Working')
    await writeFile(join(home, 'ready'), '')
    await expect.poll(() => claude.prompts.map(({ text }) => text)).toEqual(['Second'])
    expect(claude.starts).toHaveLength(1)
    claude.answer('Hi')
    await expect(page.getByRole('status')).toHaveCount(0)
    await expect(page.getByRole('alert')).toHaveCount(0)
  })

  test('starts no agent for a chat that the user closed', async ({ anvil, page, claude, folder, home }) => {
    await selectFolder(anvil, page, folder)
    await typeAndSend(page, 'First')
    await expect(page.getByRole('status')).toHaveText('Working')
    await page.locator('.tabs').getByRole('button', { name: 'Close First' }).click()
    await confirmClose(page)
    await expect(page.getByRole('status')).toHaveCount(0)
    await typeAndSend(page, 'Second')
    await writeFile(join(home, 'ready'), '')
    await expect.poll(() => claude.prompts.map(({ text }) => text)).toEqual(['Second'])
    expect(claude.starts).toHaveLength(1)
  })
})

test.describe('when the shell does not finish', () => {
  test.use({ profile: `echo $$ > "$HOME/shell"\n${waitForFile}`, claudeFolder: '.local/bin' })

  test('starts the agent and shows the reason once', async ({ anvil, page, claude, folder }) => {
    await selectFolder(anvil, page, folder)
    await typeAndSend(page, 'Hello')
    const notice = page.getByRole('alert')
    await expect(notice).toHaveText(
      'Anvil could not read the environment of your terminal. The shell did not finish in 10 seconds. Tools such as npm can be missing.',
      { timeout: 15_000 }
    )
    await expect.poll(() => claude.prompts).toHaveLength(1)
    expect(claude.starts[0].variables).not.toContain('FROM_SHELL_FILE')
    claude.exit(1)
    await expect(notice).toHaveCount(2)
    await sendPrompt(page, claude, 'Again')
    expect(claude.starts).toHaveLength(2)
    await expect(notice).toHaveCount(2)
  })

  test('ends the shell when Anvil quits', async ({ anvil, home }) => {
    await expect(() => access(join(home, 'shell'))).toPass()
    const pid = Number(await readFile(join(home, 'shell'), 'utf8'))
    expect(isRunning(pid)).toBe(true)
    await anvil.close()
    await expect.poll(() => isRunning(pid)).toBe(false)
  })
})

test.describe('when the shell stops', () => {
  test.use({ profile: 'exit 1\n', claudeFolder: '.local/bin' })

  test('starts the agent and shows the reason', async ({ anvil, page, claude, folder }) => {
    await startConversation(anvil, page, claude, folder)
    await expect(page.getByRole('alert')).toHaveText(
      'Anvil could not read the environment of your terminal. The shell stopped with an error. Tools such as npm can be missing.'
    )
  })
})

test.describe('without Claude Code', () => {
  test.use({ profile: 'PATH=/usr/bin:/bin\n', claudeFolder: null })

  test('tells the user to install it', async ({ anvil, page, folder }) => {
    await selectFolder(anvil, page, folder)
    await typeAndSend(page, 'Hello')
    await expect(page.getByRole('alert')).toHaveText(
      'Anvil cannot find Claude Code. Install it, then quit Anvil and open it again.'
    )
    await expect(page.locator('.prompt')).toHaveText('Hello')
    await expect(page.getByRole('status')).toHaveCount(0)
  })
})

test.describe('in a visible window', () => {
  test.skip(!process.env.CI, 'Shows a window, so it runs only on GitHub.')
  test.use({ profile: 'echo start >> "$HOME/shells"\n', visible: true })

  test('a second start shows the open window and keeps the turn', async ({ anvil, page, claude, folder, home }) => {
    const minimize = async () => {
      await anvil.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].minimize())
      await expect.poll(async () => (await windowState(anvil))[0].minimized).toBe(true)
    }
    const expectShown = () =>
      expect.poll(() => windowState(anvil)).toEqual([{ visible: true, minimized: false, focused: true }])

    await startConversation(anvil, page, claude, folder)

    await minimize()
    await openAgain(home)
    await expectShown()

    await anvil.evaluate(({ app }) => app.hide())
    await expect.poll(async () => (await windowState(anvil))[0].visible).toBe(false)
    const copy = join(folder, 'Anvil.app')
    await run('cp', ['-Rc', app, copy])
    await openAgain(home, copy)
    await expectShown()

    await run('open', ['-a', 'Finder'])
    await expect.poll(async () => (await windowState(anvil))[0].focused).toBe(false)
    await openAgain(home)
    await expectShown()

    await minimize()
    await anvil.evaluate(({ app }) => app.emit('activate', {}, false))
    await expectShown()

    expect(await countCopies(home)).toBe(1)
    expect(await readFile(join(home, 'shells'), 'utf8')).toBe('start\n')
    claude.answer('Still here')
    await expect(page.locator('.answer')).toHaveText('Still here')
  })

  test('starts next to a development copy', async ({ anvil, home }) => {
    const development = await _electron.launch({
      args: ['-r', resolve(__dirname, '../tests/hidden.cjs'), '.', `--user-data-dir=${home}/data`],
      env: { ...(process.env as Record<string, string>), ANVIL_CODEX_PATH: 'not-installed' }
    })
    await expect((await development.firstWindow()).getByRole('heading')).toBeVisible()
    await development.close()
    expect(await windowState(anvil)).toHaveLength(1)
  })
})
