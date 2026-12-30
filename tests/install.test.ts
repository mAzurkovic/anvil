import { expect, test as base } from '@playwright/test'
import { execFile, spawn } from 'node:child_process'
import { once } from 'node:events'
import { chmod, mkdir, mkdtemp, readFile, readdir, realpath, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { promisify } from 'node:util'

const run = promisify(execFile)
const script = resolve(__dirname, '../install.sh')

async function createApp(folder: string, version: string) {
  const contents = join(folder, 'Anvil.app/Contents')
  await mkdir(contents, { recursive: true })
  await run('plutil', ['-create', 'xml1', join(contents, 'Info.plist')])
  await run('plutil', ['-insert', 'CFBundleShortVersionString', '-string', version, join(contents, 'Info.plist')])
}

class Install {
  apps: string
  tools: string
  status = 200
  zip: Buffer = Buffer.alloc(0)
  onDownload = async () => {}

  constructor(public root: string, private url: string) {
    this.apps = join(root, 'apps')
    this.tools = join(root, 'tools')
  }

  async release(version: string) {
    const folder = join(this.root, `release-${version}`)
    await createApp(folder, version)
    await run('ditto', ['-c', '-k', '--keepParent', join(folder, 'Anvil.app'), join(folder, 'Anvil.zip')])
    this.zip = await readFile(join(folder, 'Anvil.zip'))
  }

  async replaceTool(name: string, body: string) {
    await writeFile(join(this.tools, name), `#!/bin/sh\n${body}\n`)
    await chmod(join(this.tools, name), 0o755)
  }

  async run(url = this.url) {
    const child = spawn('/bin/sh', {
      env: {
        PATH: `${this.tools}:/usr/bin:/bin:/usr/sbin:/sbin`,
        ANVIL_APPS_DIR: this.apps,
        ANVIL_ZIP_URL: url
      }
    })
    let output = ''
    child.stdout.on('data', (text) => (output += text))
    child.stderr.on('data', (text) => (output += text))
    child.stdin.end(await readFile(script))
    const [code] = await once(child, 'close')
    return { code, output }
  }

  async installedVersion() {
    expect(await readdir(this.apps)).toEqual(['Anvil.app'])
    const plist = join(this.apps, 'Anvil.app/Contents/Info.plist')
    return (await run('plutil', ['-extract', 'CFBundleShortVersionString', 'raw', plist])).stdout.trim()
  }
}

const test = base.extend<{ install: Install }>({
  install: async ({}, use) => {
    const root = await realpath(await mkdtemp(join(tmpdir(), 'anvil-install-')))
    let install: Install
    const server = createServer(async (_, response) => {
      await install.onDownload()
      response.writeHead(install.status).end(install.zip)
    }).listen(0, '127.0.0.1')
    await once(server, 'listening')
    install = new Install(root, `http://127.0.0.1:${(server.address() as AddressInfo).port}/Anvil.zip`)
    await mkdir(install.apps)
    await mkdir(install.tools)
    // GitHub runs these tests on an Intel Mac.
    await install.replaceTool('sysctl', 'echo 1')
    await install.release('0.2.0')
    await use(install)
    server.close()
    await rm(root, { recursive: true })
  }
})

async function openCopy(folder: string) {
  const copy = spawn('/bin/sleep', ['60'], { argv0: join(folder, 'Anvil.app/Contents/MacOS/Anvil') })
  await once(copy, 'spawn')
  return copy
}

test('installs the app and names the version', async ({ install }) => {
  const { code, output } = await install.run()
  expect(output).toContain(`Installed Anvil 0.2.0 in ${install.apps}.`)
  expect(code).toBe(0)
  expect(await install.installedVersion()).toBe('0.2.0')
})

test.describe('with an older version', () => {
  test.beforeEach(({ install }) => createApp(install.apps, '0.1.0'))

  async function expectNoChange(install: Install, message: string, url?: string) {
    const { code, output } = await install.run(url)
    expect(output).toContain(message)
    expect(code).toBeGreaterThan(0)
    expect(await install.installedVersion()).toBe('0.1.0')
  }

  test('replaces it', async ({ install }) => {
    expect((await install.run()).code).toBe(0)
    expect(await install.installedVersion()).toBe('0.2.0')
  })

  test('changes nothing while Anvil is open', async ({ install }) => {
    const copy = await openCopy(install.apps)
    await expectNoChange(install, 'Anvil is open. Quit Anvil and run the command again.')
    copy.kill()
  })

  test('changes nothing when Anvil opens during the download', async ({ install }) => {
    let copy: Awaited<ReturnType<typeof openCopy>> | undefined
    install.onDownload = async () => void (copy = await openCopy(install.apps))
    await expectNoChange(install, 'Anvil is open. Quit Anvil and run the command again.')
    copy!.kill()
  })

  test('replaces it while a copy in a different folder is open', async ({ install }) => {
    const copy = await openCopy(join(install.root, 'release-0.2.0'))
    expect((await install.run()).code).toBe(0)
    expect(await install.installedVersion()).toBe('0.2.0')
    copy.kill()
  })

  test('changes nothing on a Mac without Apple silicon', async ({ install }) => {
    await install.replaceTool('sysctl', 'exit 1')
    await expectNoChange(install, 'Anvil needs a Mac with Apple silicon.')
  })

  test('changes nothing on macOS 12', async ({ install }) => {
    await install.replaceTool('sw_vers', 'echo 12.7.6')
    await expectNoChange(install, 'Anvil needs macOS 13 or later.')
  })

  test('changes nothing when there is no release', async ({ install }) => {
    install.status = 404
    await expectNoChange(install, 'There is no release of Anvil.')
  })

  test('changes nothing when the server fails', async ({ install }) => {
    install.status = 500
    await expectNoChange(install, 'The download failed.')
  })

  test('changes nothing when there is no connection', async ({ install }) => {
    await expectNoChange(install, 'The download failed.', 'http://127.0.0.1:1/Anvil.zip')
  })

  test('changes nothing when the file is not complete', async ({ install }) => {
    install.zip = install.zip.subarray(0, install.zip.length / 2)
    await expectNoChange(install, 'The download failed.')
  })

  test('changes nothing when the user cannot write to the folder', async ({ install }) => {
    await chmod(install.apps, 0o555)
    await expectNoChange(install, `You cannot write to ${install.apps}.`)
    await chmod(install.apps, 0o755)
  })

  test('puts it back when the new version cannot move in', async ({ install }) => {
    await install.replaceTool('mv', 'case $1 in */new/*) exit 1 ;; esac\nexec /bin/mv "$@"')
    await expectNoChange(install, `You cannot write to ${install.apps}.`)
  })

  test('puts it back when the user stops the script', async ({ install }) => {
    await install.replaceTool('mv', '/bin/mv "$@"\ncase $1 in */Anvil.app) kill -INT $PPID ;; esac')
    await expectNoChange(install, 'Downloading Anvil.')
  })

  test('changes nothing when the script arrives in part', async ({ install }) => {
    const text = await readFile(script, 'utf8')
    const child = spawn('/bin/sh', { env: { PATH: '/usr/bin:/bin:/usr/sbin:/sbin', ANVIL_APPS_DIR: install.apps } })
    child.stdin.end(text.slice(0, text.lastIndexOf('main')))
    await once(child, 'close')
    expect(await install.installedVersion()).toBe('0.1.0')
  })
})
