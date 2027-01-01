import { useEffect, useRef, useState, type KeyboardEvent, type RefObject } from 'react'
import { inlineCommandPrefixes } from '../../shared/providers'

interface Word {
  start: number
  text: string
}

// The command or file name before the cursor. A command can only start the prompt.
function findWord(box: HTMLElement, agent: Agent): Word | null {
  const field = document.activeElement
  if (!(field instanceof HTMLTextAreaElement) || !box.contains(field)) return null
  if (field.classList.contains('code') || field.selectionStart !== field.selectionEnd) return null
  const before = field.value.slice(0, field.selectionStart)
  const isFirst = field === box.querySelector('textarea')
  const inlinePrefix = inlineCommandPrefixes[agent]
  const escaped = inlinePrefix?.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const text =
    (isFirst && /^\/\S*$/.exec(before)?.[0]) ||
    (escaped && new RegExp(`(?<!\\S)${escaped}\\S*$`).exec(before)?.[0]) ||
    /(?<!\S)@(?:"[^"\n]*|[^\s"]*)$/.exec(before)?.[0]
  return text ? { start: before.length - text.length, text } : null
}

export function useCompletions(
  sessionId: string,
  agent: Agent,
  folder: string | null,
  box: RefObject<HTMLElement | null>
) {
  const [word, setWord] = useState<Word | null>(null)
  const [found, setFound] = useState<Completion[]>([])
  const [selected, setSelected] = useState(0)
  const [closedAt, setClosedAt] = useState<number | null>(null)
  const list = useRef<HTMLDivElement>(null)
  const open = word !== null && word.start !== closedAt && found.length > 0

  useEffect(() => {
    if (!word) return setFound([])
    let current = true
    window.anvil.complete(sessionId, word.text).then((completions) => {
      if (!current) return
      setFound(completions)
      setSelected(0)
    })
    return () => { current = false }
  }, [sessionId, agent, folder, word?.text])

  useEffect(() => {
    list.current?.children[selected]?.scrollIntoView({ block: 'nearest' })
  }, [selected, found])

  function update() {
    const next = findWord(box.current!, agent)
    setWord(next)
    if (!next) setClosedAt(null)
  }

  function accept({ text }: Completion) {
    const field = document.activeElement as HTMLTextAreaElement
    field.setSelectionRange(word!.start, field.selectionStart)
    // The user can undo this, as it is the same as typed text.
    document.execCommand('insertText', false, text)
  }

  function onKeyDown(event: KeyboardEvent) {
    const { key, shiftKey, ctrlKey, altKey, metaKey } = event
    if (!open || shiftKey || ctrlKey || altKey || metaKey || event.nativeEvent.isComposing) return false
    if (key === 'ArrowDown') setSelected((selected + 1) % found.length)
    else if (key === 'ArrowUp') setSelected((selected - 1 + found.length) % found.length)
    else if (key === 'Escape') setClosedAt(word.start)
    // Enter sends a name that is already complete.
    else if (key === 'Enter' && found[selected].text.trim() === word.text) return false
    else if (key === 'Enter' || key === 'Tab') accept(found[selected])
    else return false
    event.preventDefault()
    return true
  }

  return {
    onKeyDown,
    close: () => setWord(null),
    // Only typed text opens the menu, so the arrow keys can go through the sent messages.
    fieldEvents: {
      onInput: update,
      onSelect: () => word && update(),
      onBlur: () => setWord(null)
    },
    menu: open && (
      <div className="completions-place">
        <div className="completions" role="listbox" aria-label="Suggestions" ref={list}>
          {found.map((completion, index) => (
            <div
              key={completion.text}
              className="completion"
              role="option"
              aria-selected={index === selected}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => accept(completion)}
            >
              <span className={`completion-name${completion.text[0] === '@' ? ' path' : ''}`}>
                {completion.name}
              </span>
              {completion.description && (
                <span className="completion-description">{completion.description}</span>
              )}
            </div>
          ))}
        </div>
      </div>
    )
  }
}
