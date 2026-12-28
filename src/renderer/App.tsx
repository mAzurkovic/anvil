import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react'
import { Action } from './Action'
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

function Message({ item }: { item: Item }) {
  if (item.kind === 'tool') return <Action item={item} />
  if (item.kind === 'user') return <div className="prompt">{item.text}</div>
  if (item.kind === 'notice') return <div className="notice" role="alert">{item.text}</div>
  return <div className="answer"><Markdown text={item.text} /></div>
}

function Chat({ items, working }: { items: Item[]; working: boolean }) {
  const chat = useRef<HTMLDivElement>(null)
  const following = useRef(true)
  const lastTop = useRef(0)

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

  useEffect(() => {
    chat.current!.addEventListener('toggle', () => { following.current = atEnd() }, true)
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
        {items.map((item) => <Message key={item.id} item={item} />)}
        {working && <div className="working" role="status">Working</div>}
      </div>
    </div>
  )
}

function PromptBox({ session }: { session: Session }) {
  const [text, setText] = useState('')
  const canSend = session.folder !== null && session.state !== 'working' && text.trim() !== ''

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
        <button type="button" aria-label="Send" disabled={!canSend} onClick={send}>
          <svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16">
            <path d="M8 13V3M4 7l4-4 4 4" />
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
