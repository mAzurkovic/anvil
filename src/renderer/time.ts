const MINUTE_MS = 60_000

export function shownDuration(startedAt: number, endedAt: number) {
  const seconds = Math.max(1, Math.round((endedAt - startedAt) / 1000))
  const minutes = Math.floor(seconds / 60)
  if (minutes >= 60) return `${Math.floor(minutes / 60)}h ${minutes % 60}m`
  return minutes ? `${minutes}m ${seconds % 60}s` : `${seconds}s`
}

// The time, and the day if it is not today.
export function shownTime(value: string | number, day: Intl.DateTimeFormatOptions) {
  const time = new Date(value)
  const clock = time.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })
  if (time.toDateString() === new Date().toDateString()) return clock
  return `${time.toLocaleDateString('en-GB', day)} ${clock}`
}

export function shownAge(time: number) {
  const minutes = Math.floor((Date.now() - time) / MINUTE_MS)
  if (minutes < 1) return 'now'
  if (minutes < 60) return `${minutes}m`
  if (minutes < 24 * 60) return `${Math.floor(minutes / 60)}h`
  return `${Math.floor(minutes / (24 * 60))}d`
}
