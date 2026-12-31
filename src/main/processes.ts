import type { SpawnOptions } from '@anthropic-ai/claude-agent-sdk'
import { spawn, type ChildProcess } from 'node:child_process'

const STOP_TIMEOUT_MS = 5000

const running = new Map<ChildProcess, (child: ChildProcess) => void>()
let ending = false

export function startProcess(
  { command, args, ...options }: Omit<SpawnOptions, 'signal'>,
  stop: (child: ChildProcess) => void = (child) => child.kill()
) {
  if (ending) throw new Error('Anvil quits.')
  const child = spawn(command, args, { ...options, stdio: 'pipe' })
  child.stderr.resume()
  if (child.pid) running.set(child, stop)
  child.once('exit', () => running.delete(child))
  return child
}

export function killAfterTimeout(child: ChildProcess) {
  setTimeout(() => child.kill('SIGKILL'), STOP_TIMEOUT_MS)
}

export async function endProcesses() {
  ending = true
  await Promise.all(
    [...running].map(([child, stop]) => {
      const exited = new Promise((resolve) => child.once('exit', resolve))
      stop(child)
      killAfterTimeout(child)
      return exited
    })
  )
}
