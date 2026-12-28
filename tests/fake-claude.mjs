import { connect } from 'node:net'
import { createInterface } from 'node:readline'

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
