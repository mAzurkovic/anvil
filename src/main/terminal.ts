import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { accessSync, constants, existsSync, statSync } from 'node:fs'
import { basename, join, resolve } from 'node:path'

const TIME_LIMIT_MS = 10_000
const LATE_OUTPUT_MS = 500

type Environment = Record<string, string | undefined>

interface Account {
  shell: string
  home: string
  locale: string
  env: Environment
}

export interface Terminal {
  env: Environment
  claude?: string
  codex?: string
  antigravity?: string
  failure?: string
}

function terminalLanguage(locale: string) {
  const language = `${locale.replaceAll('-', '_')}.UTF-8`
  return existsSync(join('/usr/share/locale', language)) ? language : 'en_US.UTF-8'
}

function readEnvironment({ shell, home, locale, env }: Account) {
  return new Promise<Environment>((resolve, reject) => {
    const mark = randomUUID()
    const child = spawn(shell, ['-ic', `echo ${mark}; /usr/bin/env -0; echo ${mark}`], {
      argv0: `-${basename(shell)}`,
      cwd: home,
      detached: true,
      env: { LANG: terminalLanguage(locale), ...env, TERM: 'xterm-256color' },
      stdio: ['ignore', 'pipe', 'ignore']
    })
    let output = ''

    function kill() {
      try {
        process.kill(-child.pid!, 'SIGKILL')
      } catch (error) {
        console.error(error)
      }
    }

    function finish() {
      clearTimeout(timer)
      process.off('exit', kill)
      child.stdout.destroy()
    }

    function fail(reason: string) {
      finish()
      reject(new Error(reason))
    }

    const timer = setTimeout(() => {
      kill()
      fail('The shell did not finish in 10 seconds.')
    }, TIME_LIMIT_MS)
    process.once('exit', kill)

    child.stdout.setEncoding('utf8').on('data', (text) => {
      output += text
      const [, variables, end] = output.split(`${mark}\n`)
      if (end === undefined) return
      finish()
      resolve(
        Object.fromEntries(
          variables
            .split('\0')
            .filter(Boolean)
            .map((variable) => {
              const [name] = variable.split('=', 1)
              return [name, variable.slice(name.length + 1)]
            })
        )
      )
    })
    const stopped = () => fail('The shell stopped with an error.')
    child.on('error', stopped)
    child.on('exit', () => setTimeout(stopped, LATE_OUTPUT_MS))
  })
}

function isProgram(file: string) {
  try {
    accessSync(file, constants.X_OK)
    return statSync(file).isFile()
  } catch {
    return false
  }
}

function findProgram(name: string, { PATH = '' }: Environment, home: string) {
  return [...PATH.split(':'), '.local/bin']
    .map((folder) => resolve(home, folder, name))
    .find(isProgram)
}

export async function readTerminal(account: Account): Promise<Terminal> {
  const { env, failure } = await readEnvironment(account).then(
    (env) => ({ env, failure: undefined }),
    ({ message }: Error) => ({
      env: account.env,
      failure: `Anvil could not read the environment of your terminal. ${message} Tools such as npm can be missing.`
    })
  )
  return {
    env,
    claude: findProgram('claude', env, account.home),
    codex: findProgram('codex', env, account.home),
    antigravity: findProgram('agy', env, account.home),
    failure
  }
}
