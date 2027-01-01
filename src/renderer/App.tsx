import {
  startTransition,
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type MouseEvent
} from 'react'
import { PanelSize } from './chat/FilePanel'
import { CloseQuestion } from './dialogs/CloseQuestion'
import { FolderExplorer } from './dialogs/FolderExplorer'
import { Search } from './dialogs/Search'
import { Settings } from './dialogs/Settings'
import { SessionView } from './SessionView'
import { useShortcuts, type Dialog } from './shortcuts'
import { isRenaming } from './sidebar/NameField'
import { Sidebar } from './sidebar/Sidebar'
import { useAnvil } from './state'
import { Tabs } from './Tabs'
import { Resizer, usePanelWidth, useSidebarWidth } from './ui/Resizer'

const MAX_OPEN_CHATS = 5
const noItems: Item[] = []

function frontSessions({ sessions, front }: StateEvent) {
  const workspaceId = sessions.find(({ id }) => id === front)?.workspaceId
  return sessions.filter((session) => session.workspaceId === workspaceId)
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

export function App() {
  const [sidebarOpen, setSidebarOpen] = useState(true)
  const sidebarSize = useSidebarWidth()
  const panelSize = usePanelWidth(useWindowWidth() - (sidebarOpen ? sidebarSize.width : 0))
  const [dialog, setDialog] = useState<Dialog>(null)
  const [pointedId, setPointedId] = useState<string>()
  const { failed, state, items } = useAnvil((toggle) =>
    setDialog((current) => (current === 'settings' && toggle ? null : (current ?? 'settings')))
  )
  const tabs = state ? frontSessions(state) : []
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

  const openFolder = useCallback(() => setDialog('folder'), [])

  function answerCloseQuestion(confirmed: boolean) {
    dialogClosed.current = true
    window.anvil.answerCloseQuestion(state!.closeQuestion!.id, confirmed)
  }

  function ignoreSecondClick(event: MouseEvent) {
    if (event.detail < 2) dialogClosed.current = false
    else if (dialogClosed.current) event.stopPropagation()
  }

  useEffect(() => {
    if (lastFront.current && !isRenaming()) focusPrompt()
    lastFront.current = state?.front
  }, [state?.front])

  useEffect(() => {
    if (state?.closeQuestion && dialog === 'folder') setDialog(null)
  }, [state?.closeQuestion, dialog])

  useEffect(() => {
    if (!dialog && !state?.closeQuestion) focusPrompt()
  }, [dialog])
  useShortcuts(state, tabs, setDialog, focusPrompt)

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
          sessions={tabs}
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
                problems={state.problems}
                items={items.get(session.id) ?? noItems}
                front={session.id === state.front}
                shown={session.id === pointedId || lastShown.current.includes(session.id)}
                frontPrompt={frontPrompt}
                onSelectFolder={openFolder}
              />
            ))}
          </PanelSize>
        </div>
      </div>
      {dialog === 'search' && <Search state={state} onClose={closeDialog} />}
      {dialog === 'settings' && <Settings state={state} onClose={closeDialog} />}
      {dialog === 'folder' && !state.closeQuestion && (
        <FolderExplorer sessionId={state.front} onClose={closeDialog} />
      )}
      {closeQuestion}
    </main>
  )
}
