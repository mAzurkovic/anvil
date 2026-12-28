import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent
} from 'react'
import { Action } from './Action'
import { Approval } from './Approval'
import { Markdown } from './Markdown'

const REPLY_TIMEOUT_MS = 5000
const END_TOLERANCE_PX = 2

async function connect() {
  try {
    const timeout = new Promise<never>((_, reject) =>
      setTimeout(() => reject(new Error('No reply in 5 seconds')), REPLY_TIMEOUT_MS)
    )
    const [reply, items] = await Promise.race([
      Promise.all([window.anvil.getState(), window.anvil.loadItems()]),
      timeout
    ])
    if (
      reply.type === 'state' &&
      Array.isArray(reply.workspaces) &&
      Array.isArray(reply.sessions)
    ) {
      return { session: reply.sessions[0], items }
    }
  } catch (error) {
    console.error(error)
  }
  return null
}

function mergeItems(older: Item[], newer: Item[]) {
  return [...new Map([...older, ...newer].map((item) => [item.id, item])).values()]
}

const groupedTools = ['Read', 'Grep', 'Glob']

function toRows(items: (TextItem | ToolItem)[], waiting: Set<string>) {
  const rows: (TextItem | ToolItem[])[] = []
  let group: ToolItem[] | null = null
  for (const item of items) {
    if (waiting.has(item.id)) {
      group = null
    } else if (item.kind !== 'tool') {
      rows.push(item)
      group = null
    } else if (item.state !== 'done' || !groupedTools.includes(item.name)) {
      rows.push([item])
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

function groupTitle(actions: ToolItem[]) {
  const reads = actions.filter(({ name }) => name === 'Read')
  const files = new Set(reads.map(({ summary }) => summary)).size
  const searches = actions.length - reads.length
  const read = files > 0 && `Read ${files} ${files === 1 ? 'file' : 'files'}`
  const searched = searches > 0 && `searched ${searches} ${searches === 1 ? 'time' : 'times'}`
  const title = [read, searched].filter(Boolean).join(', ')
  return title[0].toUpperCase() + title.slice(1)
}

function Message({ item }: { item: TextItem }) {
  if (item.kind === 'user') return <div className="prompt">{item.text}</div>
  if (item.kind === 'notice') return <div className="notice" role="alert">{item.text}</div>
  return <div className="answer"><Markdown text={item.text} /></div>
}

function Chat({ items, working }: { items: Item[]; working: boolean }) {
  const chat = useRef<HTMLDivElement>(null)
  const following = useRef(true)
  const lastTop = useRef(0)
  const [openActions, setOpenActions] = useState<ReadonlySet<string>>(new Set())
  const [openGroups, setOpenGroups] = useState<ReadonlySet<string>>(new Set())

  const approvals = items
    .filter((item) => item.kind === 'approval')
    .filter(({ answer }) => answer === null)
  const waiting = new Set(approvals.map(({ actionId }) => actionId))
  const rows = toRows(items.filter((item) => item.kind !== 'approval'), waiting)

  const toggleAction = useCallback((id: string, grouped: boolean) => {
    setOpenActions((current) => current.symmetricDifference(new Set([id])))
    if (grouped) setOpenGroups((current) => current.union(new Set([id])))
  }, [])

  function toggleGroup(ids: Set<string>, open: boolean) {
    if (open) setOpenActions((current) => current.difference(ids))
    setOpenGroups((current) => (open ? current.difference(ids) : current.union(ids)))
  }

  function renderRow(row: TextItem | ToolItem[]) {
    if (!Array.isArray(row)) return <Message key={row.id} item={row} />
    const grouped = row.length > 1
    const actions = row.map((item) => (
      <Action
        key={item.id}
        item={item}
        open={openActions.has(item.id)}
        grouped={grouped}
        onToggle={toggleAction}
      />
    ))
    if (!grouped) return actions
    const ids = new Set(row.map(({ id }) => id))
    const open = !ids.isDisjointFrom(openActions) || !ids.isDisjointFrom(openGroups)
    return [
      <button
        key={`group-${row[0].id}`}
        type="button"
        className="group action-line"
        aria-expanded={open}
        onClick={() => toggleGroup(ids, open)}
      >
        {groupTitle(row)}
      </button>,
      ...(open ? actions : [])
    ]
  }

  function atEnd() {
    const { scrollHeight, scrollTop, clientHeight } = chat.current!
    return scrollHeight - scrollTop - clientHeight < END_TOLERANCE_PX
  }

  function follow() {
    if (!following.current) return
    chat.current!.scrollTop = chat.current!.scrollHeight
    lastTop.current = chat.current!.scrollTop
  }

  useLayoutEffect(follow, [items, working])
  useLayoutEffect(() => { following.current = atEnd() }, [openActions, openGroups])

  useEffect(() => {
    const observer = new ResizeObserver(follow)
    observer.observe(chat.current!)
    return () => observer.disconnect()
  }, [])

  return (
    <div
      className="chat"
      ref={chat}
      onScroll={({ currentTarget: { scrollTop } }) => {
        if (atEnd()) following.current = true
        else if (scrollTop < lastTop.current) following.current = false
        lastTop.current = scrollTop
      }}
    >
      <div className="messages">
        {rows.flatMap(renderRow)}
        {approvals.map((item) => <Approval key={item.id} item={item} />)}
        {working && !approvals.length && <div className="working" role="status">Working</div>}
      </div>
    </div>
  )
}

function PromptBox({ session }: { session: Session }) {
  const [text, setText] = useState('')
  const empty = text.trim() === ''
  const canSend = session.folder !== null && !empty
  const canStop = session.state === 'working' && empty

  function send() {
    if (!canSend) return
    window.anvil.send(text)
    setText('')
  }

  function onKeyDown(event: KeyboardEvent) {
    if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing) return
    event.preventDefault()
    send()
  }

  return (
    <div className="prompt-area">
      <div className="prompt-box">
        <textarea
          aria-label="Message"
          rows={3}
          placeholder={session.state === 'new' ? 'Describe a task or ask a question' : 'Reply'}
          value={text}
          onChange={(event) => setText(event.target.value)}
          onKeyDown={onKeyDown}
        />
        <button
          type="button"
          className={canStop ? 'stop' : undefined}
          aria-label={canStop ? 'Stop' : 'Send'}
          disabled={!canSend && !canStop}
          onClick={canStop ? ({ detail }) => detail < 2 && window.anvil.stop() : send}
        >
          <svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16">
            {canStop ? (
              <rect x="2.5" y="2.5" width="11" height="11" rx="2" />
            ) : (
              <path d="M8 13V3M4 7l4-4 4 4" />
            )}
          </svg>
        </button>
      </div>
      {session.state === 'new' ? (
        <button
          type="button"
          className={session.folder ? 'folder path' : 'folder'}
          onClick={() => window.anvil.selectFolder()}
        >
          <svg aria-hidden="true" width="14" height="14" viewBox="0 0 16 16">
            <path d="M2 13V3.5h4.5L8 5.5h6V13z" />
          </svg>
          {session.folder ?? 'Select a folder'}
        </button>
      ) : (
        <div className="folder path">{session.folder}</div>
      )}
    </div>
  )
}

export function App() {
  const [failed, setFailed] = useState(false)
  const [session, setSession] = useState<Session>()
  const [items, setItems] = useState<Item[]>([])

  useEffect(() => {
    window.anvil.onEvent((event) => {
      if (event.type === 'state') setSession(event.sessions[0])
      else setItems((current) => mergeItems(current, [event.item]))
    })
    connect().then((loaded) => {
      if (!loaded) return setFailed(true)
      setSession((current) => current ?? loaded.session)
      setItems((current) => mergeItems(loaded.items, current))
    })
  }, [])

  if (failed) return <p role="status">Anvil cannot connect to the app process.</p>
  if (!session) return <p role="status" />

  return (
    <main className={session.state === 'new' ? 'first-screen' : undefined}>
      {session.state === 'new' ? (
        <h1>What should we work on?</h1>
      ) : (
        <Chat items={items} working={session.state === 'working'} />
      )}
      <PromptBox session={session} />
    </main>
  )
}
