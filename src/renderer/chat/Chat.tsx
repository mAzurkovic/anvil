import { useCallback, useLayoutEffect, useRef, useState } from 'react'
import { shownDuration, shownTime } from '../time'
import { Action } from './Action'
import { Approval } from './Approval'
import type { OpenFileHandler } from './FilePanel'
import { groupState, groupTitle } from './groups'
import { Message } from './Message'
import { Questions } from './Questions'
import { SideQuestion } from './SideQuestion'
import { finishedTurns, toRows, type Row, type Turn } from './turns'

const END_TOLERANCE_PX = 2

// What the user sees of a chat. It stays when the chat closes to free its memory.
interface ChatView {
  following: boolean
  top: number
  actions: ReadonlySet<string>
  groups: ReadonlySet<string>
  turns: ReadonlySet<string>
}

export const newView = (): ChatView => ({
  following: true,
  top: 0,
  actions: new Set(),
  groups: new Set(),
  turns: new Set()
})

export function Chat({ sessionId, agent, canContinue, view, items, onOpenFile }: {
  sessionId: string
  agent: Agent
  canContinue: boolean
  view: ChatView
  items: Item[]
  onOpenFile: OpenFileHandler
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
  const questionItems = approvals.filter((item) => item.questions?.length)
  const permissionItems = approvals.filter((item) => !item.questions?.length)
  const waiting = new Set(approvals.map(({ actionId }) => actionId).filter(Boolean))
  const chatItems = items
    .filter((item) => item.kind !== 'approval' && item.kind !== 'turn')
    .filter(({ id }) => !waiting.has(id))
  const isOpen = (ids: Set<string>) =>
    !ids.isDisjointFrom(openActions) || !ids.isDisjointFrom(openGroups)
  const isTurnOpen = ({ id, work }: Turn) => openTurns.has(id) || isOpen(work)
  const rows = toRows(chatItems, finishedTurns(items), isTurnOpen)
  const lastUserIndex = items.findLastIndex((item) => item.kind === 'user')
  const activeLimitId = canContinue
    ? items
        .slice(lastUserIndex + 1)
        .findLast((item) => item.kind === 'notice' && item.limit?.interrupted)?.id
    : undefined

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

  function renderRow(row: Row) {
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
          <span className="turn-time">{shownTime(row.endedAt, { day: 'numeric', month: 'short' })}</span>
        </button>
      )
    }
    if (!Array.isArray(row)) {
      if (row.kind === 'side') return <SideQuestion key={row.id} agent={agent} item={row} />
      return (
        <Message
          key={row.id}
          sessionId={sessionId}
          item={row}
          canContinue={row.id === activeLimitId}
          onOpenFile={onOpenFile}
        />
      )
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
        {permissionItems.map((item) => (
          <Approval key={item.id} sessionId={sessionId} item={item} />
        ))}
        {questionItems.length > 0 && <Questions sessionId={sessionId} items={questionItems} />}
      </div>
    </div>
  )
}
