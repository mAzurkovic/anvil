import {
  useRef,
  useState,
  type ClipboardEvent,
  type DragEvent,
  type KeyboardEvent,
  type MouseEvent,
  type RefObject
} from 'react'
import { flushSync } from 'react-dom'
import { toSideQuestion } from '../chat/SideQuestion'
import { Icon } from '../ui/Icon'
import { agentName } from '../ui/ProviderIcon'
import { useCompletions } from './Completions'
import { Options } from './Options'
import { addPictures, emptyDraft, Pictures } from './Pictures'
import { toDraft, toText } from './parts'
import { PromptText } from './PromptText'

export function PromptBox({ session, models, problems, sent, promptRef, onSelectFolder }: {
  session: Session
  models: StateEvent['models']
  problems: StateEvent['problems']
  sent: string[]
  promptRef?: RefObject<HTMLTextAreaElement | null>
  onSelectFolder: () => void
}) {
  const [parts, setParts] = useState(() => toDraft(''))
  const text = toText(parts)
  const setText = (text: string) => setParts(toDraft(text))
  const recalled = useRef(0)
  const [draft, setDraft] = useState(emptyDraft)
  const [adding, setAdding] = useState(0)
  const box = useRef<HTMLDivElement>(null)
  const completions = useCompletions(session.id, session.options.agent, session.folder, box)
  const lastAddition = useRef(Promise.resolve())
  const { question } = session
  const { pictures } = question ?? draft
  const empty = text.trim() === '' && !pictures.length
  const suggestion = question === null && text === '' && parts.length === 1 ? session.suggestion : null
  const canSend = session.folder !== null && question === null && !empty && !adding
  const canAskSideQuestion = Boolean(session.options.supportsSideQuestions) && session.state !== 'new'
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
        <div className="prompt-row">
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
                  <Icon size={12} box={16}>
                    <path d="M2 8h9M7.5 4.5 11 8l-3.5 3.5M14 3.5v9" />
                  </Icon>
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
            <Icon>
              {canStop ? (
                <rect x="4" y="4" width="8" height="8" rx="1.5" />
              ) : (
                <path d="M8 13V3M4 7l4-4 4 4" />
              )}
            </Icon>
          </button>
        </div>
      </div>
      {draft.problems.length > 0 && (
        <div className="picture-problems" role="alert">{draft.problems.join('\n')}</div>
      )}
      <div className="below-prompt">
        {session.state === 'new' ? (
          <button
            type="button"
            className={session.folder ? 'folder path' : 'folder'}
            onClick={onSelectFolder}
          >
            <Icon size={14} box={16}>
              <path d="M2 13V3.5h4.5L8 5.5h6V13z" />
            </Icon>
            {session.folder ?? 'Select a folder'}
          </button>
        ) : (
          <div className="folder path">{session.folder}</div>
        )}
        <Options session={session} models={models} problems={problems} />
      </div>
    </div>
  )
}
