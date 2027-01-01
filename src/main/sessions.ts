import { randomUUID } from 'node:crypto'
import { agents } from './agents'
import type { AgentEvent } from './agents/agent'
import { parseLimit } from './agents/limits'
import { defaults, lacksEffort, lacksMode, listedModel, offeredMode } from './options'
import {
  addLine, current, changed, defaultTitle, loadPicture, removeItems, savePictures, sessions, setItem, showState,
  workspaces, type OpenSession
} from './state'
import { optionNames } from './storage'
import { updateUsage } from './usage'

const NEW_TURN_AFTER_BACKGROUND_MS = 1000

// Sessions without a message follow the defaults, except for what the user selected.
export function applyDefaults() {
  for (const session of sessions.values()) {
    if (session.state !== 'new') continue
    if (!session.chosen.includes('model')) session.agent = defaults.agent
    for (const name of optionNames) {
      if (!session.chosen.includes(name)) session[name] = defaults[name]
    }
    if (lacksEffort(session)) session.effort = null
    if (lacksMode(session)) session.mode = null
  }
}

function askForNewConversation(session: OpenSession, promptIds: string[]) {
  const prompts = promptIds.map((id) => session.items.get(id) as TextItem)
  session.question = {
    text: prompts.flatMap(({ text }) => (text.trim() ? text : [])).join('\n\n'),
    pictures: prompts.flatMap(({ pictures = [] }) => pictures)
  }
  removeItems(session, promptIds)
}

export function closeOpenItems(session: OpenSession) {
  for (const item of session.items.values()) {
    if (item.kind === 'tool' && item.state === 'running') {
      setItem(session, { ...item, state: 'failed' })
    } else if (item.kind === 'approval' && item.answer === null) {
      setItem(session, { ...item, answer: 'closed' })
    }
  }
}

function closeSuggestedQuestions(session: OpenSession) {
  for (const item of session.items.values()) {
    if (item.kind === 'approval' && item.blocking === false && item.answer === null) {
      setItem(session, { ...item, answer: 'closed' })
    }
  }
}

function answerText(answer?: QuestionAnswer) {
  if (!answer || answer.skipped) return ''
  return [...answer.selected, answer.other.trim()].filter(Boolean).join(', ')
}

function formatReply(questions: Question[], answers: QuestionAnswer[], total: number) {
  const entries = questions
    .map((question, index) => ({ question: question.question, text: answerText(answers[index]) }))
    .filter(({ text }) => text)
  if (!entries.length) return ''
  if (total === 1) return entries[0].text
  return entries.map(({ question, text }) => `${question}\n${text}`).join('\n\n')
}

export function answerQuestions(session: OpenSession, replies: QuestionReply[]) {
  const suggested = replies.filter(({ itemId }) => {
    const item = session.items.get(itemId)
    return item?.kind === 'approval' && item.blocking === false && item.answer === null
  })
  const totalSuggested = suggested.reduce((sum, { itemId }) => {
    const item = session.items.get(itemId) as ApprovalItem
    return sum + (item.questions?.length ?? 0)
  }, 0)
  const replyTexts: string[] = []
  for (const { itemId, answers } of replies) {
    const item = session.items.get(itemId)
    if (!item || item.kind !== 'approval' || item.answer !== null) continue
    if (item.blocking === false) {
      const text = formatReply(item.questions ?? [], answers, totalSuggested)
      setItem(session, { ...item, answer: text ? 'allow' : 'closed' })
      if (text) replyTexts.push(text)
    } else {
      session.process?.answer(itemId, true, answers)
    }
  }
  if (replyTexts.length) send(session.id, { text: replyTexts.join('\n\n'), pictures: [] })
  else if (suggested.length) showState()
}

export async function setOptions(session: OpenSession, patch: Partial<Options>) {
  if (session.state === 'new') {
    session.chosen = optionNames.filter((name) => name in patch || session.chosen.includes(name))
    Object.assign(session, patch)
    if ('model' in patch && lacksEffort(session)) session.effort = null
    if (('agent' in patch || 'model' in patch) && lacksMode(session)) session.mode = null
    applyDefaults()
    return changed()
  }
  try {
    const inEffect = await session.process?.change(patch)
    Object.assign(session, patch)
    if (patch.model !== undefined) session.reportedModel = null
    if (patch.mode !== undefined) session.reportedMode = null
    if (inEffect?.mode) reportMode(session, inEffect.mode)
  } catch (error) {
    if (!sessions.has(session.id)) return
    return addLine(session, 'notice', (error as Error).message)
  }
  changed()
  await fitEffort(session)
}

async function fitEffort(session: OpenSession) {
  if (lacksEffort(session)) await setOptions(session, { effort: null })
}

function reportModel(session: OpenSession, model: string) {
  const switched = session.reportedModel !== null && session.reportedModel !== model
  session.reportedModel = model
  const listed = listedModel(session)?.value
  if (session.model && (switched || listed)) session.model = listed ?? model
}

function reportMode(session: OpenSession, mode: string) {
  session.reportedMode = mode
  if (session.mode) session.mode = offeredMode(session.agent, mode)
}

function endBackground(session: OpenSession) {
  clearTimeout(session.backgroundEnd)
  session.backgroundEnd = undefined
  if (current.quitting || !sessions.has(session.id)) return
  session.background = []
  if (session.state === 'ready') session.unread = true
  changed()
}

function endTurn(session: OpenSession, event: Extract<AgentEvent, { type: 'turnEnd' | 'closed' }>) {
  session.activity = null
  if (event.type === 'turnEnd' || session.state === 'working') {
    session.unread = true
    session.updatedAt = Date.now()
  }
  if (event.type === 'closed') {
    session.process = null
    if (session.background.length) endBackground(session)
    if (event.takenBack?.length) askForNewConversation(session, event.takenBack)
  }
  const { turnStartedAt: startedAt } = session
  if (startedAt) {
    session.turnStartedAt = undefined
    setItem(session, { id: randomUUID(), kind: 'turn', startedAt, endedAt: Date.now() })
  }
  session.state = 'ready'
  changed()
}

function recordItem(session: OpenSession, item: Item) {
  if (item.kind !== 'text' && item.kind !== 'notice') return setItem(session, item)
  const parsed = parseLimit(item.text, item.kind === 'notice', current.usage[session.agent])
  if (!parsed) return setItem(session, item)
  const interrupted = session.state === 'working' || session.turnStartedAt !== undefined
  const previous = [...session.items.values()].findLast(
    (entry) => entry.kind !== 'turn' && entry.id !== item.id
  )
  if (previous?.kind === 'notice' && previous.limit) {
    if (session.items.has(item.id)) removeItems(session, [item.id])
    return setItem(session, {
      ...previous,
      text: parsed.text,
      limit: {
        resetsAt: parsed.resetsAt ?? previous.limit.resetsAt,
        interrupted: previous.limit.interrupted || interrupted
      }
    })
  }
  const existing = session.items.get(item.id)
  const existingLimit = existing?.kind === 'notice' ? existing.limit : undefined
  setItem(session, {
    id: item.id,
    kind: 'notice',
    text: parsed.text,
    limit: {
      resetsAt: parsed.resetsAt ?? existingLimit?.resetsAt ?? null,
      interrupted: Boolean(existingLimit?.interrupted) || interrupted
    }
  })
}

function onAgentEvent(session: OpenSession, event: AgentEvent) {
  if (current.quitting) return
  if (event.type === 'turnEnd' || (event.type === 'closed' && session.state === 'working')) {
    updateUsage(session.agent)
  }
  if (!sessions.has(session.id)) return
  if (event.type === 'started') {
    session.resumeId = event.resumeId
    session.turnStartedAt ??= Date.now()
    session.state = 'working'
    session.suggestion = null
    reportModel(session, event.model)
    reportMode(session, event.mode)
    changed()
    fitEffort(session)
  } else if (event.type === 'mode') {
    reportMode(session, event.mode)
    changed()
  } else if (event.type === 'refused') {
    session.model = event.model
    session.effort &&= event.effort
    reportMode(session, event.mode)
  } else if (event.type === 'suggestion') {
    if (session.state !== 'ready') return
    session.suggestion = event.text
    showState()
  } else if (event.type === 'activity') {
    if (session.activity === event.text) return
    session.activity = event.text
    showState()
  } else if (event.type === 'background') {
    if (!event.tasks.length && session.background.length) {
      session.backgroundEnd ??= setTimeout(() => endBackground(session), NEW_TURN_AFTER_BACKGROUND_MS)
      return
    }
    clearTimeout(session.backgroundEnd)
    session.backgroundEnd = undefined
    session.background = event.tasks
    showState()
  } else if (event.type === 'item') {
    recordItem(session, event.item)
    if (event.item.kind === 'approval') showState()
  } else if (event.type === 'closed' || !event.more) {
    endTurn(session, event)
  }
}

export function send(sessionId: string, { text, pictures }: Prompt) {
  const session = sessions.get(sessionId)
  if (!session?.folder || session.question !== null) return
  if (!text.trim() && !pictures.length) return
  if (session.state === 'new' && session.title === defaultTitle) {
    const words = text
      .replace(/^`{3,}.*$|^\s*([-*+]|#{1,6}) +|\*\*|`/gm, '')
      .trim()
    session.title = words.split(/\s+/).slice(0, 5).join(' ') || 'Picture'
  }
  if (session.state === 'new' && lacksEffort(session)) session.effort = null
  if (session.state === 'new' && lacksMode(session)) session.mode = null
  workspaces.get(session.workspaceId)!.folder ??= session.folder
  session.turnStartedAt ??= Date.now()
  session.state = 'working'
  session.suggestion = null
  session.updatedAt = Date.now()
  closeSuggestedQuestions(session)
  const id = randomUUID()
  const pictureData = pictures.flatMap((picture) => loadPicture(picture) ?? [])
  savePictures(sessionId, pictures)
  setItem(session, { id, kind: 'user', text, pictures })
  changed()
  openProcess(session).send(id, text, pictureData)
}

function openProcess(session: OpenSession) {
  session.process ??= agents[session.agent].start(
    { folder: session.folder!, resumeId: session.resumeId, options: session },
    (event) => onAgentEvent(session, event)
  )
  return session.process
}

export async function askSideQuestion(session: OpenSession, question: string) {
  const process = openProcess(session)
  if (!process.askSideQuestion) return
  const item: SideItem = { id: randomUUID(), kind: 'side', question, state: 'running', text: '' }
  setItem(session, item)
  const answered = await process.askSideQuestion(question).then(
    (text) => ({ state: 'done' as const, text }),
    (error: Error) => ({ state: 'failed' as const, text: error.message })
  )
  if (!current.quitting && sessions.has(session.id)) setItem(session, { ...item, ...answered })
}

export function answerNewConversation(session: OpenSession, start: boolean) {
  const prompt = session.question
  if (!prompt) return
  session.question = null
  if (!start) return changed()
  session.resumeId = null
  addLine(session, 'info', 'A new conversation started.')
  send(session.id, prompt)
}
