import { connect } from 'node:net'
import { createInterface } from 'node:readline'

if (process.argv.includes('--no-session-persistence')) {
  const models = JSON.parse(process.env.FAKE_CLAUDE_MODELS ?? 'null')
  if (!models) process.exit(1)
  const settings = JSON.parse(process.env.FAKE_CLAUDE_SETTINGS ?? 'null')
  const chosen = /--model[= ](\S+)/.exec(process.argv.join(' '))?.[1] ?? settings?.model
  const model = models.find(({ value }) => value === chosen)?.resolvedModel ?? chosen
  const applied = settings && { model, effort: settings.efforts[model] ?? null }
  const effective = { permissions: { defaultMode: settings?.mode } }
  const commands = [
    { name: 'compact', description: 'Free up context', argumentHint: '<instructions>', aliases: ['shorten'] },
    { name: 'my-ship', description: 'Check, then ship', argumentHint: '' },
    { name: 'ship', description: `Ship ${process.cwd()}`, argumentHint: '' }
  ]
  const files = ['src/', 'src/login.ts', 'src/logout.ts', 'my notes.md']
  for await (const line of createInterface({ input: process.stdin })) {
    const { type, request_id, request } = JSON.parse(line)
    if (type !== 'control_request') throw new Error(`Anvil sent ${type} without a session`)
    const reply =
      request.subtype === 'get_usage'
        ? await (await fetch(`http://127.0.0.1:${process.env.FAKE_USAGE_PORT}`)).json()
        : request.subtype === 'file_suggestions'
          ? { subtype: 'success', response: { suggestions: files.filter((path) => path.includes(request.query)).map((path) => ({ path })) } }
        : { subtype: 'success', response: { commands, models, ...(applied && { applied, effective }) } }
    const response = { ...reply, request_id }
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
  const { exit, stderr, ignoreStop } = JSON.parse(line)
  if (ignoreStop) process.on('SIGTERM', () => {})
  else if (exit === undefined) process.stdout.write(line + '\n')
  else process.stderr.write(stderr, () => process.exit(exit))
})
