import { execFileSync } from 'node:child_process'
import { lstatSync, readdirSync, readFileSync } from 'node:fs'
import { extname, join, relative } from 'node:path'

const MAX_SRC_LINES = 360
const CODE_EXTS = new Set(['.ts', '.tsx', '.js', '.mjs', '.cjs'])
const ALLOWED_EMAIL_DOMAINS = /(?:@users\.noreply\.github\.com|@anthropic\.com|@example\.com)\b/i

const ALLOWED_COMMIT_EMAIL = /(?:@users\.noreply\.github\.com|^noreply@github\.com)$/i

const ONE_WAY = [
  {
    scope: 'src/',
    owner: 'src/main/folders.ts',
    pattern: /\bhomedir\b/,
    message: 'use homeDir() from src/main/folders.ts, because homedir() can end with a slash'
  },
  {
    scope: 'src/renderer/',
    owner: 'src/renderer/ui/Dialog.tsx',
    pattern: /<dialog\b/,
    message: 'use Dialog from src/renderer/ui/Dialog.tsx, which keeps the focus inside'
  },
  {
    scope: 'src/',
    pattern: /\bshow(?:OpenDialog|SaveDialog|MessageBox)(?:Sync)?\b/,
    message: 'use a dialog in src/renderer/dialogs instead of a macOS dialog'
  },
  {
    scope: 'tests/',
    owner: 'tests/anvil.ts',
    pattern: /\bmodeControl\([^)]*\)\s*\.selectOption\(/,
    message: 'use selectMode() from tests/anvil.ts, which waits for the change'
  },
  {
    scope: 'tests/',
    pattern: /\.now\(\)\s*-\s*\w+\)\s*\.toBeLessThan/,
    message: 'a slow machine misses a time limit, so wait for the result or check the order of events'
  }
]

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

function git(...args) {
  return execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 2 ** 28 }).trim()
}

function findBase() {
  const ref = `origin/${process.env.GITHUB_BASE_REF || 'main'}`
  try {
    return git('merge-base', 'HEAD', ref)
  } catch {
    fail(ref, 0, 'not found, so lint cannot check the new changes. Run git fetch origin')
  }
}

function checkPrivateData(rel) {
  if (rel === 'scripts/lint.mjs' || !lstatSync(rel, { throwIfNoEntry: false })?.isFile()) return
  const text = readFileSync(rel, 'utf8')
  if (text.includes('\0')) return
  text.split('\n').forEach((line, index) => {
    if (/(?:\/Users\/|\/home\/|[A-Z]:\\Users\\)/.test(line)) fail(rel, index + 1, 'local path in tracked file')
    for (const [email] of line.matchAll(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g)) {
      if (!ALLOWED_EMAIL_DOMAINS.test(email)) fail(rel, index + 1, 'email address in tracked file')
    }
  })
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
    for (const { scope, owner, pattern, message } of ONE_WAY) {
      if (rel.startsWith(scope) && rel !== owner && pattern.test(line)) fail(rel, number, message)
    }
    if (/\b(?:N?FR|OQ|US)-?[0-9]+\b|\b(?:D|M)-[0-9]+\b|\bR[0-9]+\b|\b(?:requirements|tasks|progress)\.md\b|\bspecs\//.test(line)) {
      fail(rel, number, 'spec or requirement reference')
    }
    if (!inSrc) return
    if (/\b(?:hidden\.cjs|skipTaskbar|ANVIL_HIDE)\b/.test(line)) {
      fail(rel, number, 'hidden-window logic is not allowed in src/')
    }
    const code = line.replace(/'[^']*'|"[^"]*"|`[^`]*`/g, '').replace(/\/\/.*$/, '')
    if (/(?:[:=]\s*any\b|\bas\s+any\b|[<,|&]\s*any\s*(?:[>,|&[]|$))/.test(code)) fail(rel, number, 'explicit any is not allowed in src/')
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

function checkComment(file, number, line) {
  const text = line.trim()
  if (/^\/[/*]|\{\/\*|\s\/\/\s/.test(text) && !/\/\/\s*(?:@ts-|eslint-|vite-)/.test(text)) {
    fail(file, number, 'avoid comments in new code')
  }
}

function checkNewComments(base) {
  for (const file of git('ls-files', '--others', '--exclude-standard', '--', 'src', 'tests').split('\n').filter(Boolean)) {
    readFileSync(file, 'utf8').split('\n').forEach((line, index) => checkComment(file, index + 1, line))
  }
  const diffArgs = base === git('rev-parse', 'HEAD') ? ['HEAD'] : [base]
  const diff = git('diff', '-U0', ...diffArgs, '--', 'src', 'tests')
  let currentFile = ''
  let currentLine = 0
  for (const line of diff.split('\n')) {
    if (line.startsWith('+++ b/')) {
      currentFile = line.slice(6)
    } else if (line.startsWith('@@ ')) {
      const hit = line.match(/\+(\d+)/)
      currentLine = hit ? Number(hit[1]) : 0
    } else if (line.startsWith('+') && !line.startsWith('+++')) {
      checkComment(currentFile, currentLine, line.slice(1))
      currentLine++
    }
  }
}

function checkCssClasses() {
  const known = new Set()
  const addSelectors = (text) => {
    for (const hit of text.matchAll(/\.([a-zA-Z_][a-zA-Z0-9_-]*)/g)) known.add(hit[1])
  }
  const walkCss = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.name.startsWith('.')) continue
      const full = join(dir, entry.name)
      if (entry.isDirectory()) walkCss(full)
      else if (extname(entry.name) === '.css') addSelectors(readFileSync(full, 'utf8'))
    }
  }
  walkCss('src/renderer/styles')
  for (const file of [...walk('tests'), ...walk('src/renderer')]) {
    const text = readFileSync(file, 'utf8')
    for (const hit of text.matchAll(/['"`][^'"`]*\.([a-zA-Z_][a-zA-Z0-9_-]*)/g)) known.add(hit[1])
  }
  for (const file of walk('src/renderer')) {
    if (extname(file) !== '.tsx') continue
    const rel = relative(process.cwd(), file)
    const text = readFileSync(file, 'utf8')
    for (const hit of text.matchAll(/\bclassName="([^"]+)"/g)) {
      const line = text.slice(0, hit.index).split('\n').length
      for (const name of hit[1].trim().split(/\s+/)) {
        if (name && !known.has(name)) fail(rel, line, `unused CSS class "${name}"`)
      }
    }
  }
}

function checkUnusedTestHelpers() {
  const allFiles = walk('tests').filter((file) => extname(file) === '.ts')
  const contents = new Map(allFiles.map((file) => [relative(process.cwd(), file), readFileSync(file, 'utf8')]))
  const allText = [...contents.values()].join('\n')
  const anvil = contents.get('tests/anvil.ts')
  if (anvil) {
    const other = [...contents.entries()].filter(([rel]) => rel !== 'tests/anvil.ts').map(([, text]) => text).join('\n')
    for (const hit of anvil.matchAll(/^export\s+(?:(?:async\s+)?function|const)\s+([A-Za-z0-9_]+)/gm)) {
      const name = hit[1]
      if (!new RegExp(`\\b${name}\\b`).test(other)) {
        const line = anvil.slice(0, hit.index).split('\n').length
        fail('tests/anvil.ts', line, `unused test helper "${name}"`)
      }
    }
  }
  for (const [rel, text] of contents) {
    if (rel === 'tests/anvil.ts' || rel.endsWith('.test.ts') || !/^export\s+class\s+Fake/m.test(text)) continue
    for (const hit of text.matchAll(/^  (?:private\s+)?(?:async\s+)?([A-Za-z0-9_]+)\s*\(/gm)) {
      const name = hit[1]
      if (['constructor', 'close', 'start', 'connect'].includes(name)) continue
      if (!new RegExp(`\\.${name}\\s*\\(`).test(allText)) {
        const line = text.slice(0, hit.index).split('\n').length
        fail(rel, line, `unused fake provider method "${name}"`)
      }
    }
  }
}

function checkCommitEmails(base) {
  for (const row of git('log', '--no-merges', '--format=%h %ae %ce', `${base}..HEAD`).split('\n').filter(Boolean)) {
    const [sha, ...emails] = row.split(' ')
    if (!emails.every((email) => ALLOWED_COMMIT_EMAIL.test(email))) {
      fail(`commit ${sha}`, 0, 'the author and committer must use a @users.noreply.github.com address')
    }
  }
}

const codeFiles = ['src', 'tests', 'scripts'].flatMap(walk)
codeFiles.forEach(checkFile)
new Set([...git('ls-files').split('\n'), ...codeFiles]).forEach(checkPrivateData)
checkProviderParity()
checkCssClasses()
checkUnusedTestHelpers()
const base = findBase()
if (base) {
  checkNewComments(base)
  checkCommitEmails(base)
}

if (errors.length) {
  console.error(errors.join('\n'))
  process.exit(1)
}
