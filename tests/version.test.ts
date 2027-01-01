import { expect, test as base } from '@playwright/test'
import { execFile } from 'node:child_process'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { promisify } from 'node:util'

const run = promisify(execFile)
const script = resolve(__dirname, '../scripts/version.sh')

class Repository {
  constructor(public folder: string) {}

  async git(...args: string[]) {
    const author = ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', '-c', 'commit.gpgsign=false']
    return (await run('git', [...author, ...args], { cwd: this.folder })).stdout.trim()
  }

  async commit(file: string) {
    await mkdir(dirname(join(this.folder, file)), { recursive: true })
    await writeFile(join(this.folder, file), String(Math.random()))
    await this.git('add', '.')
    await this.git('commit', '-m', file)
  }

  async next(...bump: string[]) {
    return (await run('sh', [script, ...bump], { cwd: this.folder })).stdout.trim().split('\n')
  }
}

const test = base.extend<{ repository: Repository }>({
  repository: async ({}, use) => {
    const folder = await mkdtemp(join(tmpdir(), 'anvil-version-'))
    const repository = new Repository(folder)
    await repository.git('init', '-b', 'main')
    await repository.commit('src/main.ts')
    await use(repository)
    await rm(folder, { recursive: true })
  }
})

test('starts at 0.0.1 without a release', async ({ repository }) => {
  expect(await repository.next()).toEqual(['version=0.0.1', 'release=true'])
})

test.describe('after releases', () => {
  test.beforeEach(async ({ repository }) => {
    for (const tag of ['v0.1.9', 'v0.1.10', 'v9.0.0-beta', 'other']) await repository.git('tag', tag)
  })

  test('releases a change of the app as the next patch', async ({ repository }) => {
    await repository.commit('src/main.ts')
    await repository.commit('README.md')
    expect(await repository.next()).toEqual(['version=0.1.11', 'release=true'])
  })

  test('does not release a change of the docs or the tests', async ({ repository }) => {
    await repository.commit('README.md')
    await repository.commit('tests/app.test.ts')
    expect(await repository.next()).toEqual(['version=0.1.11', 'release=false'])
  })

  test('releases a minor or major version on request', async ({ repository }) => {
    await repository.commit('README.md')
    expect(await repository.next('minor')).toEqual(['version=0.2.0', 'release=true'])
    expect(await repository.next('major')).toEqual(['version=1.0.0', 'release=true'])
  })

  test('does not release the same commit again', async ({ repository }) => {
    expect(await repository.next()).toContain('release=false')
    expect(await repository.next('minor')).toContain('release=false')
  })

  test('does not release a commit that is older than the last release', async ({ repository }) => {
    await repository.commit('src/main.ts')
    const older = await repository.git('rev-parse', 'HEAD')
    await repository.commit('src/main.ts')
    await repository.git('tag', 'v0.1.11')
    await repository.git('checkout', older)
    expect(await repository.next()).toEqual(['version=0.1.12', 'release=false'])
  })

  test('refuses an unknown type of version', async ({ repository }) => {
    await expect(repository.next('huge')).rejects.toThrow('Unknown type of version: huge')
  })
})
