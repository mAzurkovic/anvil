import { execFileSync } from 'node:child_process'
import { readdirSync, readFileSync } from 'node:fs'
import { extname, join, relative } from 'node:path'

const MAX_SRC_LINES = 360
const CODE_EXTS = new Set(['.ts', '.tsx', '.js', '.mjs', '.cjs'])
const ALLOWED_EMAIL_DOMAINS = /(?:@users\.noreply\.github\.com|@anthropic\.com|@example\.com)\b/i

const errors = []

function fail(file, line, message) {
  errors.push(`${file}${line ? `:${line}` : ''}: ${message}`)
}

function walk(dir) {
  const files = []
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name.startsWith('.') || entry.name === 'node_modules') continue
    const full = join(dir, entry.name)
    if (entry.isDirectory()) files.push(...walk(full))
    else if (CODE_EXTS.has(extname(entry.name))) files.push(full)
  }
  return files
}

function checkFile(file) {
  const rel = relative(process.cwd(), file)
  if (rel === 'scripts/lint.mjs') return
  const text = readFileSync(file, 'utf8')
  const lines = text.split('\n')
  const inSrc = rel.startsWith('src/')

  if (inSrc && lines.length > MAX_SRC_LINES) {
    fail(rel, 0, `file has ${lines.length} lines (max ${MAX_SRC_LINES})`)
  }

  lines.forEach((line, index) => {
    const number = index + 1
    if (/\b(?:TODO|FIXME)\b/.test(line)) fail(rel, number, 'remove TODO/FIXME')
    if (/(?:\/Users\/|\/home\/|[A-Z]:\\Users\\)/.test(line)) fail(rel, number, 'local path in tracked file')
    const email = line.match(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/)
    if (email && !ALLOWED_EMAIL_DOMAINS.test(email[0])) fail(rel, number, `email address (${email[0]})`)
    if (/\b(?:N?FR|OQ|US)-?[0-9]+\b|\b(?:D|M)-[0-9]+\b|\bR[0-9]+\b|\b(?:requirements|tasks|progress)\.md\b|\bspecs\//.test(line)) {
      fail(rel, number, 'spec or requirement reference')
    }
    if (!inSrc) return
    if (/\b(?:hidden\.cjs|skipTaskbar|ANVIL_HIDE)\b/.test(line)) {
      fail(rel, number, 'hidden-window logic is not allowed in src/')
    }
    const code = line.replace(/\/\/.*$/, '')
    if (/(?::\s*any\b|\bas\s+any\b|<any>)/.test(code)) fail(rel, number, 'explicit any is not allowed in src/')
  })
}

function checkProviderParity() {
  const api = readFileSync('src/shared/api.ts', 'utf8')
  const match = api.match(/type\s+Agent\s*=\s*([^\n]+)/)
  if (!match) return fail('src/shared/api.ts', 0, 'could not find type Agent')
  const agents = [...match[1].matchAll(/'([^']+)'/g)].map((hit) => hit[1])
  for (const [file, label] of [
    ['src/shared/providers.ts', 'providerModes'],
    ['src/main/agents/index.ts', 'agents'],
    ['src/renderer/ui/ProviderIcon.tsx', 'providers']
  ]) {
    const content = readFileSync(file, 'utf8')
    for (const agent of agents) {
      if (!new RegExp(`\\b${agent}\\s*:`).test(content)) {
        fail(file, 0, `missing provider "${agent}" in ${label}`)
      }
    }
  }
}

function checkDiffComments() {
  const ref = process.env.GITHUB_BASE_REF ? `origin/${process.env.GITHUB_BASE_REF}` : 'origin/main'
  let base
  try {
    base = execFileSync('git', ['merge-base', 'HEAD', ref], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim()
  } catch {
    return
  }
  const head = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim()
  const diffArgs = base === head ? ['diff', '-U0', 'HEAD', '--', 'src', 'tests'] : ['diff', '-U0', base, '--', 'src', 'tests']
  const diff = execFileSync('git', diffArgs, { encoding: 'utf8' })
  let currentFile = ''
  let currentLine = 0
  for (const line of diff.split('\n')) {
    if (line.startsWith('+++ b/')) {
      currentFile = line.slice(6)
    } else if (line.startsWith('@@ ')) {
      const hit = line.match(/\+(\d+)/)
      currentLine = hit ? Number(hit[1]) : 0
    } else if (line.startsWith('+') && !line.startsWith('+++')) {
      const added = line.slice(1).trim()
      if ((added.startsWith('//') || added.startsWith('/*')) && !/^\/\/\s*(?:@ts-|eslint-|vite-)/.test(added)) {
        fail(currentFile, currentLine, 'avoid comments in new code')
      }
      currentLine++
    }
  }
}

for (const dir of ['src', 'tests', 'scripts']) {
  for (const file of walk(dir)) checkFile(file)
}
checkProviderParity()
checkDiffComments()

if (errors.length) {
  console.error(errors.join('\n'))
  process.exit(1)
}
