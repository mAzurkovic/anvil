import { app } from 'electron'
import { execFile } from 'node:child_process'
import { inboxState } from '../shared/states'

const MIN_MS_BETWEEN_SOUNDS = 1000

let lastSoundAt = -Infinity
let waiting = new Map<string, ReturnType<typeof inboxState>>()

export function updateAlerts({ sessions, front, sound }: StateEvent) {
  const before = waiting
  waiting = new Map(sessions.map((session) => [session.id, inboxState(session)]))
  app.setBadgeCount([...waiting.values()].filter(Boolean).length)
  const startsToWait = [...waiting].some(
    ([id, state]) => state && id !== front && before.has(id) && before.get(id) !== state
  )
  if (!sound || !startsToWait || performance.now() - lastSoundAt < MIN_MS_BETWEEN_SOUNDS) return
  lastSoundAt = performance.now()
  execFile('/usr/bin/afplay', ['/System/Library/Sounds/Glass.aiff'], (error) => {
    if (error) console.error(error)
  })
}
