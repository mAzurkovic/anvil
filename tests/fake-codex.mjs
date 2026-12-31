#!/usr/bin/env node
import { connect } from 'node:net'

const socket = connect(Number(process.env.FAKE_CODEX_PORT), '127.0.0.1')
socket.write(JSON.stringify({ pid: process.pid, args: process.argv.slice(2) }) + '\n')
process.stdin.pipe(socket)

let unread = ''
let hangs
socket.setEncoding('utf8').on('data', (text) => {
  const lines = (unread + text).split('\n')
  unread = lines.pop()
  for (const line of lines) {
    const { exit, stderr, hang } = JSON.parse(line)
    if (hang) hangs = setInterval(() => {}, 1000)
    else if (exit === undefined) process.stdout.write(line + '\n')
    else process.stderr.write(stderr, () => process.exit(exit))
  }
})
socket.on('error', () => {})
socket.on('close', () => hangs || process.exit())
