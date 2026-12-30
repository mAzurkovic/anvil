import type { SpawnOptions } from '@anthropic-ai/claude-agent-sdk'
import { spawn, type ChildProcess } from 'node:child_process'

const STOP_TIMEOUT_MS = 5000

const running = new Set<ChildProcess>()
let ending = false

export function startProcess({ command, args, ...options }: SpawnOptions) {
  if (ending) throw new Error('Anvil quits.')
  const child = spawn(command, args, { ...options, stdio: 'pipe' })
  child.stderr.resume()
  if (child.pid) running.add(child)
  child.once('exit', () => running.delete(child))
  return child
}

export function killAfterTimeout(child: ChildProcess) {
  setTimeout(() => child.kill('SIGKILL'), STOP_TIMEOUT_MS)
}

export async function endProcesses() {
  ending = true
  await Promise.all(
    [...running].map((child) => {
      const exited = new Promise((resolve) => child.once('exit', resolve))
      child.kill()
      killAfterTimeout(child)
      return exited
    })
  )
}
