import {
  memo,
  startTransition,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ClipboardEvent,
  type DragEvent,
  type KeyboardEvent,
  type MouseEvent,
  type RefObject
} from 'react'
import { flushSync } from 'react-dom'
import { Action } from './Action'
import { Approval } from './Approval'
import { CloseQuestion } from './CloseQuestion'
import { useCompletions } from './Completions'
import { FilePanel, PanelSize, type OpenFile } from './FilePanel'
import { Files, Markdown, type MessageFiles } from './Markdown'
import { Options } from './Options'
import { addPictures, emptyDraft, Pictures } from './Pictures'
import { PromptText, SentText, toDraft, toText } from './PromptText'
import { agentName } from './ProviderIcon'
import { Questions } from './Questions'
import { Resizer, usePanelWidth, useSidebarWidth } from './Resizer'
import { Search } from './Search'
import { Settings } from './Settings'
import { SideQuestion, toSideQuestion } from './SideQuestion'
import { isRenaming, Sidebar } from './Sidebar'
import { CloseButton, Tabs } from './Tabs'
import { shownDuration, WorkStatus } from './WorkStatus'

const REPLY_TIMEOUT_MS = 5000
const END_TOLERANCE_PX = 2
const MAX_OPEN_CHATS = 5
const noItems: Item[] = []

function frontSessions({ sessions, front }: StateEvent) {
  const workspaceId = sessions.find(({ id }) => id === front)?.workspaceId
  return sessions.filter((session) => session.workspaceId === workspaceId)
}

// Keeps the objects that did not change, so their views do not render again.
function keepSame<T>(old: T, next: T): T {
  return JSON.stringify(old) === JSON.stringify(next) ? old : next
}

function mergeState(old: StateEvent | undefined, next: StateEvent): StateEvent {
  if (!old) return next
  const sessions = new Map(old.sessions.map((session) => [session.id, session]))
  return {
    ...next,
    models: keepSame(old.models, next.models),
    sessions: next.sessions.map((session) => keepSame(sessions.get(session.id) ?? session, session))
  }
}

async function load() {
  const state = await window.anvil.getState()
  if (
    state.type !== 'state' ||
    !Array.isArray(state.workspaces) ||
    !Array.isArray(state.sessions)
  ) {
    throw new Error('The reply is not a state')
  }
  const items = await Promise.all(
    state.sessions.map(async ({ id }) => [id, await window.anvil.loadItems(id)] as const)
  )
  return { state, items }
}

async function connect() {
  try {
    const timeout = new Promise<never>((_, reject) =>
      setTimeout(() => reject(new Error('No reply in 5 seconds')), REPLY_TIMEOUT_MS)
    )
    return await Promise.race([load(), timeout])
  } catch (error) {
    console.error(error)
    return null
  }
}

function useWindowWidth() {
  return useSyncExternalStore(
    (onChange) => {
      window.addEventListener('resize', onChange)
      return () => window.removeEventListener('resize', onChange)
    },
    () => window.innerWidth
  )
}

function mergeItems(older: Item[], newer: Item[]) {
  return [...new Map([...older, ...newer].map((item) => [item.id, item])).values()]
}

type ChatItem = TextItem | ToolItem | SideItem

interface Turn {
  id: string
  startedAt: number
  endedAt: number
  // The tool calls, and the text before the last of them.
  work: Set<string>
}

function finishedTurns(items: Item[]) {
  const turns: Turn[] = []
  let current: Item[] = []
  for (const item of items) {
    if (item.kind !== 'turn') {
      current.push(item)
      continue
    }
    const work = current
      .slice(0, current.findLastIndex(({ kind }) => kind === 'tool') + 1)
      .filter(({ kind }) => kind === 'tool' || kind === 'text')
    if (work.length) turns.push({ ...item, work: new Set(work.map(({ id }) => id)) })
    current = []
  }
  return turns
}

function toRows(items: ChatItem[], turns: Turn[], isOpen: (turn: Turn) => boolean) {
  const rows: (TextItem | SideItem | ToolItem[] | Turn)[] = []
  const shown = new Set<Turn>()
  let group: ToolItem[] | null = null
  const turnOf = new Map(turns.flatMap((turn) => [...turn.work].map((id) => [id, turn] as const)))
  for (const item of items) {
    const turn = turnOf.get(item.id)
    if (turn && !shown.has(turn)) {
      shown.add(turn)
      rows.push(turn)
      group = null
    }
    if (turn && !isOpen(turn)) continue
    if (item.kind !== 'tool') {
      rows.push(item)
      group = null
    } else if (group) {
      group.push(item)
    } else {
      group = [item]
      rows.push(group)
    }
  }
  return rows
}

const kindsOfWork = [
  { tools: ['Read'], verb: 'read', unit: 'file' },
  { tools: ['Grep', 'Glob', 'WebSearch'], verb: 'searched', unit: 'time' },
  { tools: ['Edit', 'Write', 'NotebookEdit'], verb: 'edited', unit: 'file' },
  { tools: ['Bash'], verb: 'ran', unit: 'command' },
  { tools: ['AskUserQuestion'], verb: 'asked', unit: 'time' }
]

// "mcp__claude_ai_Slack__read_thread" is a tool of Slack.
function providerOf(name: string) {
  const server = /^mcp__(?:claude_ai_)?(.+?)__/.exec(name)?.[1]
  return server?.replaceAll('_', ' ') ?? name
}

function groupTitle(actions: ToolItem[]) {
  const count = (total: number, unit: string) => `${total} ${unit}${total === 1 ? '' : 's'}`
  const known = kindsOfWork.flatMap(({ tools, verb, unit }) => {
    const used = actions.filter(({ name }) => tools.includes(name))
    const total = unit === 'file' ? new Set(used.map(({ summary }) => summary)).size : used.length
    return total ? `${verb} ${count(total, unit)}` : []
  })
  const others = Map.groupBy(
    actions.filter(({ name }) => !kindsOfWork.some(({ tools }) => tools.includes(name))),
    ({ name }) => providerOf(name)
  )
  const used = [...others].map(([name, { length }]) => `used ${name} ${count(length, 'time')}`)
  const title = [...known, ...used].join(', ')
  return title[0].toUpperCase() + title.slice(1)
}

function groupState(actions: ToolItem[]) {
  const running = actions.findLast(({ state }) => state === 'running')
  if (running?.description) return running.description
  if (running) return `${providerOf(running.name)} ${running.summary}`.trim()
  const failed = actions.filter(({ state }) => state === 'failed').length
  const denied = actions.filter(({ state }) => state === 'denied').length
  return [failed && `${failed} failed`, denied && `${denied} denied`].filter(Boolean).join(', ')
}

function endTime({ endedAt }: Turn) {
  const end = new Date(endedAt)
  const time = end.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })
  if (end.toDateString() === new Date().toDateString()) return time
  return `${end.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })} ${time}`
}

function Message({ sessionId, item, onOpenFile }: {
  sessionId: string
  item: TextItem
  onOpenFile: (item: OpenFile['item'], name?: string) => void
}) {
  const { id } = item
  const files = useMemo<MessageFiles>(
    () => ({
      find: (name) => window.anvil.findFile(sessionId, id, name),
      open: (summary, name) => onOpenFile({ id, summary }, name)
    }),
    [sessionId, id, onOpenFile]
  )

  if (item.kind === 'user') {
    return (
      <div className="prompt">
        {item.pictures?.length ? <Pictures ids={item.pictures} /> : null}
        <SentText text={item.text} />
      </div>
    )
  }
  if (item.kind === 'notice') {
    return (
      <div className="notice" role="alert">
        <span>{item.text}</span>
        <CloseButton label="Dismiss" onClick={() => window.anvil.removeNotice(sessionId, item.id)} />
      </div>
    )
  }
  if (item.kind === 'info') return <div className="info">{item.text}</div>
  return (
    <Files value={files}>
      <div className="answer"><Markdown text={item.text} /></div>
    </Files>
  )
}

// What the user sees of a chat. It stays when the chat closes to free its memory.
interface ChatView {
  following: boolean
  top: number
  actions: ReadonlySet<string>
  groups: ReadonlySet<string>
  turns: ReadonlySet<string>
}

const newView = (): ChatView => ({
  following: true,
  top: 0,
  actions: new Set(),
  groups: new Set(),
  turns: new Set()
})

function Chat({ sessionId, view, items, onOpenFile }: {
  sessionId: string
  view: ChatView
  items: Item[]
  onOpenFile: (item: OpenFile['item'], name?: string) => void
}) {
  const chat = useRef<HTMLDivElement>(null)
  const restored = useRef(false)
  const latestItems = useRef(items)
  latestItems.current = items
  const [openActions, setOpenActions] = useState(view.actions)
  const [openGroups, setOpenGroups] = useState(view.groups)
  const [openTurns, setOpenTurns] = useState(view.turns)

  const approvals = items
    .filter((item) => item.kind === 'approval')
    .filter(({ answer }) => answer === null)
  const waiting = new Set(approvals.map(({ actionId }) => actionId))
  const chatItems = items
    .filter((item) => item.kind !== 'approval' && item.kind !== 'turn')
    .filter(({ id }) => !waiting.has(id))
  const isOpen = (ids: Set<string>) =>
    !ids.isDisjointFrom(openActions) || !ids.isDisjointFrom(openGroups)
  const isTurnOpen = ({ id, work }: Turn) => openTurns.has(id) || isOpen(work)
  const rows = toRows(chatItems, finishedTurns(items), isTurnOpen)

  // A turn stays open when the user closes the last open part of it.
  const keepTurnOpen = useCallback((id: string) => {
    const turn = finishedTurns(latestItems.current).find(({ work }) => work.has(id))
    if (turn) setOpenTurns((current) => current.union(new Set([turn.id])))
  }, [])

  const toggleAction = useCallback((id: string, grouped: boolean) => {
    keepTurnOpen(id)
    setOpenActions((current) => current.symmetricDifference(new Set([id])))
    if (grouped) setOpenGroups((current) => current.union(new Set([id])))
  }, [])

  function toggleGroup(row: ToolItem[], open: boolean) {
    const ids = new Set(row.map(({ id }) => id))
    keepTurnOpen(row[0].id)
    if (open) setOpenActions((current) => current.difference(ids))
    setOpenGroups((current) => (open ? current.difference(ids) : current.union(ids)))
  }

  function toggleTurn(turn: Turn) {
    const open = isTurnOpen(turn)
    if (open) {
      setOpenActions((current) => current.difference(turn.work))
      setOpenGroups((current) => current.difference(turn.work))
    }
    setOpenTurns((current) =>
      open ? current.difference(new Set([turn.id])) : current.union(new Set([turn.id]))
    )
  }

  function renderRow(row: TextItem | SideItem | ToolItem[] | Turn) {
    if ('work' in row) {
      return (
        <button
          key={row.id}
          type="button"
          className="turn"
          aria-expanded={isTurnOpen(row)}
          onClick={() => toggleTurn(row)}
        >
          <span className="turn-title">Worked for {shownDuration(row.startedAt, row.endedAt)}</span>
          <span className="turn-time">{endTime(row)}</span>
        </button>
      )
    }
    if (!Array.isArray(row)) {
      if (row.kind === 'side') return <SideQuestion key={row.id} item={row} />
      return <Message key={row.id} sessionId={sessionId} item={row} onOpenFile={onOpenFile} />
    }
    const grouped = row.length > 1
    const actions = row.map((item) => (
      <Action
        key={item.id}
        item={item}
        open={openActions.has(item.id)}
        grouped={grouped}
        onToggle={toggleAction}
        onOpenFile={onOpenFile}
      />
    ))
    if (!grouped) return actions
    const ids = new Set(row.map(({ id }) => id))
    const open = isOpen(ids)
    const state = groupState(row)
    return [
      <button
        key={`group-${row[0].id}`}
        type="button"
        className="group"
        aria-expanded={open}
        onClick={() => toggleGroup(row, open)}
      >
        <span className="group-title">{groupTitle(row)}</span>
        {state && <span className="group-state">{state}</span>}
      </button>,
      ...(open ? actions : [])
    ]
  }

  function atEnd() {
    const { scrollHeight, scrollTop, clientHeight } = chat.current!
    return scrollHeight - scrollTop - clientHeight < END_TOLERANCE_PX
  }

  function follow() {
    // A hidden chat has no size and cannot scroll.
    if (!chat.current!.clientHeight) return
    if (view.following) {
      chat.current!.scrollTop = chat.current!.scrollHeight
      view.top = chat.current!.scrollTop
    } else if (!restored.current) {
      chat.current!.scrollTop = view.top
    }
    restored.current = true
  }

  useLayoutEffect(follow, [items])
  useLayoutEffect(() => {
    Object.assign(view, { actions: openActions, groups: openGroups, turns: openTurns })
    if (chat.current!.clientHeight) view.following = atEnd()
  }, [openActions, openGroups, openTurns])

  useLayoutEffect(() => {
    const observer = new ResizeObserver(follow)
    observer.observe(chat.current!)
    return () => observer.disconnect()
  }, [])

  return (
    <div
      className="chat"
      ref={chat}
      onScroll={({ currentTarget: { scrollTop } }) => {
        if (atEnd()) view.following = true
        else if (scrollTop < view.top) view.following = false
        view.top = scrollTop
      }}
    >
      <div className="messages">
        {rows.flatMap(renderRow)}
        {approvals.map((item) =>
          item.questions ? (
            <Questions key={item.id} sessionId={sessionId} item={item} questions={item.questions} />
          ) : (
            <Approval key={item.id} sessionId={sessionId} item={item} />
          )
        )}
      </div>
    </div>
  )
}

function PromptBox({ session, models, codexProblem, sent, promptRef }: {
  session: Session
  models: StateEvent['models']
  codexProblem: StateEvent['codexProblem']
  sent: string[]
  promptRef?: RefObject<HTMLTextAreaElement | null>
}) {
  const [parts, setParts] = useState(() => toDraft(''))
  const text = toText(parts)
  const setText = (text: string) => setParts(toDraft(text))
  const recalled = useRef(0)
  const [draft, setDraft] = useState(emptyDraft)
  const [adding, setAdding] = useState(0)
  const box = useRef<HTMLDivElement>(null)
  const completions = useCompletions(session.id, box)
  const lastAddition = useRef(Promise.resolve())
  const { question } = session
  const { pictures } = question ?? draft
  const empty = text.trim() === '' && !pictures.length
  const suggestion = question === null && text === '' && parts.length === 1 ? session.suggestion : null
  const canSend = session.folder !== null && question === null && !empty && !adding
  const canAskSideQuestion = session.options.agent === 'claude' && session.state !== 'new'
  const placeholder =
    session.state === 'new'
      ? 'Describe a task or ask a question'
      : canAskSideQuestion && session.workingSince !== null
        ? 'Reply, or type /btw to ask a quick question'
        : 'Reply'
  const canStop = ['working', 'needs'].includes(session.state) && question === null && empty

  function send() {
    if (!canSend) return
    const sideQuestion = canAskSideQuestion && toSideQuestion(text)
    if (sideQuestion) window.anvil.askSideQuestion(session.id, sideQuestion)
    else window.anvil.send(session.id, text, pictures)
    completions.close()
    flushSync(() => {
      setText('')
      // A side question has only text, so the pictures wait for the next message.
      if (!sideQuestion) setDraft(emptyDraft)
    })
    // The field with the focus can be gone.
    if (parts.length > 1) promptRef?.current?.focus()
  }

  async function add(files: File[]) {
    if (question !== null) return
    const run = async () => setDraft(await addPictures(files))
    setAdding((count) => count + 1)
    lastAddition.current = lastAddition.current.then(run, run)
    try {
      await lastAddition.current
    } finally {
      setAdding((count) => count - 1)
    }
  }

  function removePicture(id: string) {
    setDraft({ pictures: pictures.filter((picture) => picture !== id), problems: [] })
    promptRef?.current?.focus()
  }

  function onPaste(event: ClipboardEvent) {
    const files = [...event.clipboardData.files]
    const copiedInFinder = files.some((file) => window.anvil.isOnDisk(file))
    if (!files.length || (event.clipboardData.getData('text/plain') && !copiedInFinder)) return
    event.preventDefault()
    add(files)
  }

  function onDrop(event: DragEvent) {
    const files = [...event.dataTransfer.files]
    if (!files.length) return
    event.preventDefault()
    add(files)
  }

  function recall(step: number, field: HTMLTextAreaElement) {
    const fields = field.parentElement!
    const atEnd = field === fields.lastElementChild && field.selectionStart === field.value.length
    if (text === '' && parts.length === 1) recalled.current = sent.length
    else if (text !== sent[recalled.current] || !atEnd) return false
    if (field.selectionStart !== field.selectionEnd) return false
    recalled.current = Math.min(Math.max(recalled.current + step, 0), sent.length)
    flushSync(() => setText(sent[recalled.current] ?? ''))
    const last = fields.lastElementChild as HTMLTextAreaElement
    last.focus()
    last.setSelectionRange(last.value.length, last.value.length)
    return true
  }

  function onKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (completions.onKeyDown(event)) return
    const { shiftKey, ctrlKey, altKey, metaKey } = event
    const plain = !(shiftKey || ctrlKey || altKey || metaKey || event.nativeEvent.isComposing)
    if (event.key === 'Tab' && suggestion && plain) {
      event.preventDefault()
      return setText(suggestion)
    }
    if (['ArrowUp', 'ArrowDown'].includes(event.key) && plain && question === null) {
      if (recall(event.key === 'ArrowUp' ? -1 : 1, event.currentTarget)) event.preventDefault()
      return
    }
    if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing) return
    event.preventDefault()
    if (!event.repeat) send()
  }

  function answer(event: MouseEvent, start: boolean) {
    if (event.detail > 1) return
    if (!start) {
      setText([question!.text, text].filter((part) => part.trim()).join('\n\n'))
      setDraft({ ...draft, pictures: [...question!.pictures, ...draft.pictures] })
    }
    window.anvil.answerQuestion(session.id, start)
    promptRef?.current?.focus()
  }

  return (
    <div className="prompt-area">
      {question !== null && (
        <section className="approval question" aria-label="Start a new conversation?">
          {agentName(session.options.agent)} cannot continue this conversation. A new conversation
          does not remember the earlier messages.
          <div className="approval-buttons">
            <button type="button" className="allow" onClick={(event) => answer(event, true)}>
              Start new conversation
            </button>
            <button type="button" onClick={(event) => answer(event, false)}>Cancel</button>
          </div>
        </section>
      )}
      {completions.menu}
      <div
        className="prompt-box"
        ref={box}
        {...completions.fieldEvents}
        onPaste={onPaste}
        onDragOver={(event) => {
          if (event.dataTransfer.types.includes('Files')) event.preventDefault()
        }}
        onDrop={onDrop}
      >
        {pictures.length > 0 && (
          <Pictures ids={pictures} onRemove={question === null ? removePicture : undefined} />
        )}
        <div className="prompt-text">
          <PromptText
            parts={question ? toDraft(question.text) : parts}
            promptRef={promptRef}
            description={suggestion ? 'Press Tab to use the suggestion' : undefined}
            placeholder={suggestion ?? placeholder}
            readOnly={question !== null}
            onChange={setParts}
            onKeyDown={onKeyDown}
          />
          {suggestion && (
            <div className="suggestion">
              <span className="suggestion-text" aria-hidden="true">{suggestion}</span>
              <button
                type="button"
                className="suggestion-key"
                aria-label="Use the suggestion"
                tabIndex={-1}
                onClick={() => {
                  setText(suggestion)
                  promptRef?.current?.focus()
                }}
              >
                Tab
                <svg aria-hidden="true" width="12" height="12" viewBox="0 0 16 16">
                  <path d="M2 8h9M7.5 4.5 11 8l-3.5 3.5M14 3.5v9" />
                </svg>
              </button>
            </div>
          )}
        </div>
        <button
          type="button"
          className={canStop ? 'stop' : undefined}
          aria-label={canStop ? 'Stop' : 'Send'}
          disabled={!canSend && !canStop}
          onClick={canStop ? ({ detail }) => detail < 2 && window.anvil.stop(session.id) : send}
        >
          <svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16">
            {canStop ? (
              <rect x="4" y="4" width="8" height="8" rx="1.5" />
            ) : (
              <path d="M8 13V3M4 7l4-4 4 4" />
            )}
          </svg>
        </button>
      </div>
      {draft.problems.length > 0 && (
        <div className="picture-problems" role="alert">{draft.problems.join('\n')}</div>
      )}
      <div className="below-prompt">
        {session.state === 'new' ? (
          <button
            type="button"
            className={session.folder ? 'folder path' : 'folder'}
            onClick={() => window.anvil.selectFolder(session.id)}
          >
            <svg aria-hidden="true" width="14" height="14" viewBox="0 0 16 16">
              <path d="M2 13V3.5h4.5L8 5.5h6V13z" />
            </svg>
            {session.folder ?? 'Select a folder'}
          </button>
        ) : (
          <div className="folder path">{session.folder}</div>
        )}
        <Options session={session} models={models} codexProblem={codexProblem} />
      </div>
    </div>
  )
}

const SessionView = memo(function SessionView({
  session,
  models,
  codexProblem,
  items,
  front,
  shown,
  frontPrompt
}: {
  session: Session
  models: StateEvent['models']
  codexProblem: StateEvent['codexProblem']
  items: Item[]
  front: boolean
  shown: boolean
  frontPrompt: RefObject<HTMLTextAreaElement | null>
}) {
  const [view] = useState(newView)
  const [file, setFile] = useState<OpenFile | null>(null)
  const openFile = useCallback(
    (item: OpenFile['item'], name?: string) => setFile({ item, name, view: 'File' }),
    []
  )

  function closeFile() {
    setFile(null)
    frontPrompt.current?.focus()
  }

  return (
    <div className="session" hidden={!front}>
      <div className={session.state === 'new' ? 'conversation first-screen' : 'conversation'}>
        {session.state === 'new' ? (
          <h1>What should we work on?</h1>
        ) : (
          // Closing a chat loses an answer that the user did not send.
          (shown || session.state === 'needs') && (
            <Chat
              sessionId={session.id}
              view={view}
              items={items}
              onOpenFile={openFile}
            />
          )
        )}
        <WorkStatus session={session} items={items} />
        <PromptBox
          session={session}
          models={models}
          codexProblem={codexProblem}
          sent={items.flatMap((item) => {
            if (item.kind === 'side') return `/btw ${item.question}`
            return (item.kind === 'user' && item.text) || []
          })}
          promptRef={front ? frontPrompt : undefined}
        />
      </div>
      {file && (
        <FilePanel
          sessionId={session.id}
          items={items}
          file={file}
          front={front}
          onShow={setFile}
          onClose={closeFile}
        />
      )}
    </div>
  )
})

export function App() {
  const [failed, setFailed] = useState(false)
  const [sidebarOpen, setSidebarOpen] = useState(true)
  const sidebarSize = useSidebarWidth()
  const panelSize = usePanelWidth(useWindowWidth() - (sidebarOpen ? sidebarSize.width : 0))
  const [dialog, setDialog] = useState<'search' | 'settings' | null>(null)
  const [pointedId, setPointedId] = useState<string>()
  const [state, setState] = useState<StateEvent>()
  const [items, setItems] = useState<ReadonlyMap<string, Item[]>>(new Map())
  const frontPrompt = useRef<HTMLTextAreaElement>(null)
  const lastFront = useRef<string>(undefined)
  const dialogClosed = useRef(false)
  const lastShown = useRef<string[]>([])
  if (state && lastShown.current[0] !== state.front) {
    const others = lastShown.current.filter((id) => id !== state.front)
    lastShown.current = [state.front, ...others].slice(0, MAX_OPEN_CHATS)
  }

  function focusPrompt() {
    frontPrompt.current?.focus()
  }

  function toggleSidebar() {
    setSidebarOpen(!sidebarOpen)
    focusPrompt()
  }

  function closeDialog() {
    dialogClosed.current = true
    setDialog(null)
  }

  function answerCloseQuestion(confirmed: boolean) {
    dialogClosed.current = true
    window.anvil.answerCloseQuestion(state!.closeQuestion!.id, confirmed)
  }

  function ignoreSecondClick(event: MouseEvent) {
    if (event.detail < 2) dialogClosed.current = false
    else if (dialogClosed.current) event.stopPropagation()
  }

  useEffect(() => {
    const replaced = new Set<string>()
    window.anvil.onEvent((event) => {
      if (event.type === 'state') {
        const open = new Set(event.sessions.map(({ id }) => id))
        setState((current) => mergeState(current, event))
        setItems((current) =>
          [...current.keys()].every((id) => open.has(id))
            ? current
            : new Map([...current].filter(([id]) => open.has(id)))
        )
      } else if (event.type === 'settings') {
        setDialog((current) => current === 'settings' && event.toggle ? null : (current ?? 'settings'))
      } else if (event.type === 'items') {
        replaced.add(event.sessionId)
        setItems((current) => new Map(current).set(event.sessionId, event.items))
      } else {
        const { sessionId, item } = event
        setItems((current) =>
          new Map(current).set(sessionId, mergeItems(current.get(sessionId) ?? [], [item]))
        )
      }
    })
    connect().then((loaded) => {
      if (!loaded) return setFailed(true)
      setState((current) => current ?? loaded.state)
      setItems((current) => {
        const merged = new Map(current)
        for (const [id, older] of loaded.items) {
          if (!replaced.has(id)) merged.set(id, mergeItems(older, current.get(id) ?? []))
        }
        return merged
      })
    })
  }, [])

  useEffect(() => {
    if (lastFront.current && !isRenaming()) focusPrompt()
    lastFront.current = state?.front
  }, [state?.front])

  useEffect(() => {
    if (!dialog) focusPrompt()
  }, [dialog])

  // A layout effect, so a shortcut never uses the tabs from before the last change.
  useLayoutEffect(() => {
    if (!state) return
    const { closeQuestion } = state
    const sessions = frontSessions(state)

    function onKeyDown(event: globalThis.KeyboardEvent) {
      if (event.key === 'Escape' && document.querySelector('.usage:popover-open')) focusPrompt()
      if (!event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return
      const key = event.key.toLowerCase()
      const position = /^Digit([1-9])$/.exec(event.code)?.[1]
      if (!['k', ',', 't', 'w'].includes(key) && !position) return
      event.preventDefault()
      if (closeQuestion) return
      const wanted = key === 'k' ? 'search' : key === ',' ? 'settings' : null
      if (wanted && !event.repeat) {
        setDialog((current) => (current === wanted ? null : (current ?? wanted)))
      }
      // Escape closes the dialog before the state changes.
      if (wanted || document.querySelector('dialog[open]')) return
      if (position) {
        const session = sessions[Number(position) - 1]
        if (!session) return
        window.anvil.showSession(session.id)
      } else if (key === 't') {
        window.anvil.createSession()
      } else if (!event.repeat) {
        window.anvil.closeSession()
      }
      focusPrompt()
    }

    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [state])

  const closeQuestion = state?.closeQuestion && (
    <CloseQuestion
      key={state.closeQuestion.id}
      {...state.closeQuestion}
      onAnswer={answerCloseQuestion}
    />
  )

  if (failed) {
    return (
      <>
        <p role="status">Anvil cannot connect to the app process.</p>
        {closeQuestion}
      </>
    )
  }
  if (!state) return <p role="status" />

  return (
    <main onClickCapture={ignoreSecondClick} onDoubleClickCapture={ignoreSecondClick}>
      {state.saveError && (
        <div className="notice save-error" role="alert">
          Anvil cannot save your chats: {state.saveError}. New messages can be lost when Anvil quits.
        </div>
      )}
      <Sidebar
        state={state}
        open={sidebarOpen}
        width={sidebarSize.width}
        onHide={toggleSidebar}
        onSearch={() => setDialog('search')}
        onSettings={() => setDialog('settings')}
        onPoint={(id) => startTransition(() => setPointedId(id))}
        focusPrompt={focusPrompt}
      />
      {sidebarOpen && <Resizer label="Sidebar width" size={sidebarSize} />}
      <div className="workspace">
        <Tabs
          sessions={frontSessions(state)}
          front={state.front}
          sidebarOpen={sidebarOpen}
          onShowSidebar={toggleSidebar}
          onClick={focusPrompt}
        />
        <div className="sessions">
          <PanelSize value={panelSize}>
            {state.sessions.map((session) => (
              <SessionView
                key={session.id}
                session={session}
                models={state.models}
                codexProblem={state.codexProblem}
                items={items.get(session.id) ?? noItems}
                front={session.id === state.front}
                shown={session.id === pointedId || lastShown.current.includes(session.id)}
                frontPrompt={frontPrompt}
              />
            ))}
          </PanelSize>
        </div>
      </div>
      {dialog === 'search' && <Search state={state} onClose={closeDialog} />}
      {dialog === 'settings' && (
        <Settings state={state} onClose={closeDialog} />
      )}
      {closeQuestion}
    </main>
  )
}
