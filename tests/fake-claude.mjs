import { connect } from 'node:net'
import { createInterface } from 'node:readline'

if (process.argv.includes('--no-session-persistence')) {
  const models = JSON.parse(process.env.FAKE_CLAUDE_MODELS ?? 'null')
  if (!models) process.exit(1)
  for await (const line of createInterface({ input: process.stdin })) {
    const { type, request_id } = JSON.parse(line)
    if (type !== 'control_request') throw new Error(`Anvil sent ${type} to get the models`)
    const response = { subtype: 'success', request_id, response: { commands: [], models } }
    process.stdout.write(JSON.stringify({ type: 'control_response', response }) + '\n')
  }
  process.exit()
}

const socket = connect(Number(process.env.FAKE_CLAUDE_PORT), '127.0.0.1')
socket.on('close', () => process.exit())
socket.write(
  JSON.stringify({
    pid: process.pid,
    args: process.argv.slice(2),
    cwd: process.cwd(),
    variables: Object.keys(process.env)
  }) + '\n'
)
process.stdin.pipe(socket, { end: false })

createInterface({ input: socket }).on('line', (line) => {
  const { exit, stderr } = JSON.parse(line)
  if (exit === undefined) process.stdout.write(line + '\n')
  else process.stderr.write(stderr, () => process.exit(exit))
})
