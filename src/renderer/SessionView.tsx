import { memo, useCallback, useState, type RefObject } from 'react'
import { Chat, newView } from './chat/Chat'
import { FilePanel, type OpenFile, type OpenFileHandler } from './chat/FilePanel'
import { WorkStatus } from './chat/WorkStatus'
import { PromptBox } from './prompt/PromptBox'

export const SessionView = memo(function SessionView({
  session,
  models,
  problems,
  items,
  front,
  shown,
  frontPrompt,
  onSelectFolder
}: {
  session: Session
  models: StateEvent['models']
  problems: StateEvent['problems']
  items: Item[]
  front: boolean
  shown: boolean
  frontPrompt: RefObject<HTMLTextAreaElement | null>
  onSelectFolder: () => void
}) {
  const [view] = useState(newView)
  const [file, setFile] = useState<OpenFile | null>(null)
  const openFile = useCallback<OpenFileHandler>(
    (item, name) => setFile({ item, name, view: 'File' }),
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
          (shown || session.state === 'needs' || items.some((item) => item.kind === 'approval' && item.answer === null)) && (
            <Chat
              sessionId={session.id}
              agent={session.options.agent}
              canContinue={session.state !== 'working' && session.question === null}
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
          problems={problems}
          sent={items.flatMap((item) => {
            if (item.kind === 'side') return `/btw ${item.question}`
            return (item.kind === 'user' && item.text) || []
          })}
          promptRef={front ? frontPrompt : undefined}
          onSelectFolder={onSelectFolder}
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
