const WARNING_PREFIX = /^\s*[\u26A0\uFE0F]+\s*/u
const LIMIT_NOTICE_PATTERN =
  /\b(?:quota|usage\s+limit|rate\s+limit|credit\s+limit|spending\s+limit|weekly\s+limit|session\s+limit|hit\s+your\s+(?:[\w-]+\s+)?limit|reached\s+(?:your\s+)?(?:[\w-]+\s+)?(?:limit|quota|capacity)|over\s+capacity|out\s+of\s+(?:usage|credits|quota)|usageLimitExceeded)\b/i
const STANDALONE_LIMIT_PATTERN =
  /^(?:(?:individual\s+)?quota\s+(?:reached|exceeded)|you(?:'ve| have)\s+(?:hit|reached)\s+your\s+(?:[\w-]+\s+)?(?:usage\s+|rate\s+|weekly\s+|session\s+)?limit|usage\s+limit\s+(?:reached|exceeded)|rate\s+limit\s+(?:reached|exceeded)|model\s+is\s+(?:currently\s+)?over\s+capacity|capacity\s+(?:limit\s+)?reached)\b/i
const RELATIVE_RESET_PATTERN =
  /(?:[·\-–—]\s*)?\b(?:resets?|will\s+reset|try\s+again|retry|available)\s+in\s+((?:\d+\s*(?:days?|d|hours?|hrs?|hr|h|minutes?|mins?|min|m|seconds?|secs?|sec|s)\s*,?\s*(?:and\s+)?)+)\.?/i
const UNIT_PATTERN =
  /(\d+)\s*(days?|d|hours?|hrs?|hr|h|minutes?|mins?|min|m|seconds?|secs?|sec|s)(?![a-z])/gi
const ISO_PATTERN = /\b\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})\b/
const CLOCK_RESET_PATTERN =
  /\b(?:resets?|will\s+reset)(?:\s+(?:at|on))?\s+(?:(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\s+(\d{1,2})(?:,?\s+(?:at\s+)?)?)?(\d{1,2})(?::(\d{2}))?\s*(am|pm)?(?:\s*\(([^)]+)\)|\s+(UTC|GMT))?/i

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec']
const DAY_MS = 86_400_000
const MAX_TEXT_LIMIT_LENGTH = 300

export interface ParsedLimit {
  text: string
  resetsAt: number | null
}

function unitMs(unit: string) {
  const short = unit.toLowerCase()
  if (short.startsWith('d')) return DAY_MS
  if (short.startsWith('h')) return 3_600_000
  if (short.startsWith('m')) return 60_000
  return 1_000
}

function parseDurationMs(fragment: string) {
  let total = 0
  for (const match of fragment.matchAll(UNIT_PATTERN)) {
    total += Number(match[1]) * unitMs(match[2])
  }
  return total > 0 ? total : null
}

function parseClockReset(text: string, now: number) {
  const match = CLOCK_RESET_PATTERN.exec(text)
  if (!match) return null
  const [, monthText, dayText, hourText, minuteText, meridiem, parenTz, plainTz] = match
  if (!meridiem && minuteText === undefined) return null
  let hour = Number(hourText)
  const minute = minuteText ? Number(minuteText) : 0
  if (meridiem) {
    const lower = meridiem.toLowerCase()
    if (hour === 12) hour = lower === 'am' ? 0 : 12
    else if (lower === 'pm') hour += 12
  }
  if (hour > 23 || minute > 59) return null
  const tz = (parenTz ?? plainTz ?? '').trim().toUpperCase()
  const isUtc = tz === 'UTC' || tz === 'GMT'
  if (tz && !isUtc) return null
  const ref = new Date(now)
  const year = isUtc ? ref.getUTCFullYear() : ref.getFullYear()
  const month = monthText ? MONTHS.indexOf(monthText.toLowerCase().slice(0, 3)) : (isUtc ? ref.getUTCMonth() : ref.getMonth())
  const day = dayText ? Number(dayText) : (isUtc ? ref.getUTCDate() : ref.getDate())
  const make = (y: number, m: number, d: number) =>
    isUtc ? Date.UTC(y, m, d, hour, minute) : new Date(y, m, d, hour, minute).getTime()
  let target = make(year, month, day)
  if (!monthText && target <= now) target += DAY_MS
  else if (monthText && target < now - DAY_MS) target = make(year + 1, month, day)
  return Number.isFinite(target) ? target : null
}

function usageReset(usage: Usage | undefined, now: number) {
  if (!usage?.limits.length) return null
  const withTime = usage.limits
    .map((entry) => ({ percent: entry.percent, time: entry.resetsAt ? Date.parse(entry.resetsAt) : Number.NaN }))
    .filter(({ time }) => Number.isFinite(time) && time > now)
  const exhausted = withTime.filter(({ percent }) => percent >= 100)
  const candidates = exhausted.length ? exhausted : withTime
  if (!candidates.length) return null
  return Math.min(...candidates.map(({ time }) => time))
}

function cleanLimitText(text: string, stripRelative: RegExpExecArray | null) {
  if (!stripRelative || !/^\s*(?:[·\-–—]\s*)?(?:resets?|will\s+reset)\b/i.test(stripRelative[0])) {
    return text
  }
  const trimmed = (
    text.slice(0, stripRelative.index) + text.slice(stripRelative.index + stripRelative[0].length)
  )
    .replace(/\s*[·\-–—]\s*$/, '')
    .replace(/\s{2,}/g, ' ')
    .trim()
  return trimmed || text
}

export function parseLimit(
  raw: string,
  isNotice: boolean,
  usage?: Usage,
  now = Date.now()
): ParsedLimit | null {
  const hadWarning = WARNING_PREFIX.test(raw)
  const clean = raw.replace(WARNING_PREFIX, '').trim()
  if (!clean) return null
  if (isNotice) {
    if (!LIMIT_NOTICE_PATTERN.test(clean)) return null
  } else {
    if (clean.length > MAX_TEXT_LIMIT_LENGTH || clean.includes('```') || clean.split('\n').length > 3) {
      return null
    }
    const matched = hadWarning
      ? LIMIT_NOTICE_PATTERN.test(clean)
      : STANDALONE_LIMIT_PATTERN.test(clean)
    if (!matched) return null
  }

  const relative = RELATIVE_RESET_PATTERN.exec(clean)
  const relativeMs = relative ? parseDurationMs(relative[1]) : null
  const iso = ISO_PATTERN.exec(clean)
  const isoTime = iso ? Date.parse(iso[0]) : Number.NaN
  const resetsAt =
    (relativeMs !== null ? now + relativeMs : null) ??
    (Number.isFinite(isoTime) ? isoTime : null) ??
    parseClockReset(clean, now) ??
    usageReset(usage, now)

  return {
    text: cleanLimitText(clean, relativeMs !== null ? relative : null),
    resetsAt
  }
}
