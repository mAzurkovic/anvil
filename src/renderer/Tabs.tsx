import { useEffect, useRef, useState, type MouseEvent, type RefObject } from 'react'
import { CloseSession, IconButton, SidebarButton } from './ui/buttons'
import { isRenaming, NameField } from './ui/NameField'
import { ProviderIcon } from './ui/ProviderIcon'
import { StateDot } from './ui/StateDot'

function Tab({ session, current, firstClick, frontTab, focusPrompt }: {
  session: Session
  current: boolean
  firstClick: RefObject<Node | null>
  frontTab: RefObject<HTMLDivElement | null>
  focusPrompt: () => void
}) {
  const { id, title } = session
  const [renaming, setRenaming] = useState(false)
  const menu = useRef<HTMLDivElement>(null)
  const menuId = `tab-menu-${id}`

  function openMenu(event: MouseEvent) {
    if (renaming) return
    event.preventDefault()
    const popover = menu.current
    if (!popover) return
    if (!popover.matches(':popover-open')) popover.showPopover()
    const left = Math.min(event.clientX, window.innerWidth - popover.offsetWidth - 8)
    const top = Math.min(event.clientY, window.innerHeight - popover.offsetHeight - 8)
    popover.style.left = `${Math.max(8, left)}px`
    popover.style.top = `${Math.max(8, top)}px`
  }

  return (
    <div className="tab" ref={current ? frontTab : undefined} onContextMenu={openMenu}>
      {renaming ? (
        <div className="tab-name">
          <StateDot sessions={[session]} />
          <NameField
            label="Session name"
            name={title}
            current={current}
            focusPrompt={focusPrompt}
            onSave={(name) => {
              window.anvil.renameSession(id, name)
              setRenaming(false)
            }}
          />
          <ProviderIcon provider={session.options.agent} />
        </div>
      ) : (
        <button
          type="button"
          className="tab-name"
          aria-current={current}
          title={title}
          onClick={({ detail }) => detail < 2 && window.anvil.showSession(id)}
          onDoubleClick={({ currentTarget }) => {
            if (currentTarget.contains(firstClick.current)) setRenaming(true)
          }}
        >
          <StateDot sessions={[session]} />
          <span className="tab-title">{title}</span>
          <ProviderIcon provider={session.options.agent} />
        </button>
      )}
      <CloseSession id={id} title={title} />
      <div
        id={menuId}
        ref={menu}
        className="menu tab-menu"
        popover="auto"
        onClick={(event) => event.stopPropagation()}
        onContextMenu={(event) => {
          event.preventDefault()
          event.stopPropagation()
        }}
      >
        <button
          type="button"
          popoverTarget={menuId}
          onClick={() => setRenaming(true)}
        >
          Rename
        </button>
      </div>
    </div>
  )
}

export function Tabs({ sessions, front, sidebarOpen, onShowSidebar, focusPrompt }: {
  sessions: Session[]
  front: string
  sidebarOpen: boolean
  onShowSidebar: () => void
  focusPrompt: () => void
}) {
  const frontTab = useRef<HTMLDivElement>(null)
  const firstClick = useRef<Element>(null)
  const frontSession = sessions.find(({ id }) => id === front)

  useEffect(() => {
    frontTab.current?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [front, frontSession?.title, ['working', 'needs'].includes(frontSession?.state ?? '')])

  return (
    <div
      className={sidebarOpen ? 'tabs' : 'tabs beside-buttons'}
      role="group"
      aria-label="Sessions"
      onClickCapture={(event) => {
        if (event.detail < 2) firstClick.current = event.target as Element
      }}
      onClick={() => !isRenaming() && focusPrompt()}
    >
      {!sidebarOpen && (
        <SidebarButton label="Show sidebar" arrow="M9 6l2 2-2 2" onClick={onShowSidebar} />
      )}
      {sessions.map((session) => (
        <Tab
          key={session.id}
          session={session}
          current={session.id === front}
          firstClick={firstClick}
          frontTab={frontTab}
          focusPrompt={focusPrompt}
        />
      ))}
      <IconButton className="add" label="New session" onClick={() => window.anvil.createSession()}>
        <path d="M8 3v10M3 8h10" />
      </IconButton>
    </div>
  )
}
