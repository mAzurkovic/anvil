import { Fragment, useLayoutEffect, useRef, useState, type KeyboardEvent, type RefObject } from 'react'
import { flushSync } from 'react-dom'
import { DraftFormat, hasFormat, nextItem, SentFormat } from './Formatted'

export interface Part {
  text: string
  // The word after ``` when the part is code, for example "ts". It can be empty.
  language?: string
}

const isCode = ({ language }: Part) => language !== undefined

// Always starts and ends with normal text, so the user can type before and after code.
export function toParts(text: string): Part[] {
  const parts: Part[] = []
  let end = 0
  for (const match of text.matchAll(/^(`{3,})([^`\n]*)\n(?:([\s\S]*?)\n)?\1$/gm)) {
    parts.push({ text: text.slice(end, match.index).replace(/\n$/, '') })
    parts.push({ text: match[3] ?? '', language: match[2] })
    end = match.index + match[0].length + 1
  }
  return [...parts, { text: text.slice(end) }]
}

export function toText(parts: Part[]) {
  return parts
    .filter(({ text }) => text)
    .map(({ text, language }) => {
      if (language === undefined) return text
      const longest = Math.max(2, ...(text.match(/`+/g) ?? []).map(({ length }) => length))
      const fence = '`'.repeat(longest + 1)
      return `${fence}${language}\n${text}\n${fence}`
    })
    .join('\n')
}

// Text that would change on the way back stays as it is.
export function toDraft(text: string): Part[] {
  const parts = toParts(text)
  return toText(parts) === text ? parts : [{ text }]
}

export function SentText({ text }: { text: string }) {
  const parts = toParts(text)
  if (parts.length === 1) return <SentFormat text={text} first />
  return parts.map((part, index) =>
    isCode(part) ? (
      <pre key={index}><code>{part.text}</code></pre>
    ) : (
      part.text.trim() && <SentFormat key={index} text={part.text} first={index === 0} />
    )
  )
}

export function PromptText({ parts, promptRef, placeholder, description, readOnly, onChange, onKeyDown }: {
  parts: Part[]
  promptRef?: RefObject<HTMLTextAreaElement | null>
  placeholder: string
  description?: string
  readOnly: boolean
  onChange: (parts: Part[]) => void
  onKeyDown: (event: KeyboardEvent<HTMLTextAreaElement>) => void
}) {
  const fields = useRef<HTMLDivElement>(null)
  const cursor = useRef<{ index: number; position: number }>(null)
  const [focused, setFocused] = useState(0)
  const current = Math.min(focused, parts.length - 1)

  useLayoutEffect(() => {
    if (!cursor.current) return
    const { index, position } = cursor.current
    cursor.current = null
    moveTo(index, position)
  }, [parts])

  function moveTo(index: number, position: number) {
    const field = fields.current!.querySelectorAll('textarea')[index]
    field.focus()
    field.setSelectionRange(position, position)
  }

  function change(next: Part[], index: number, position: number) {
    cursor.current = { index, position }
    onChange(next)
  }

  function editParts(event: KeyboardEvent<HTMLTextAreaElement>, index: number) {
    const { selectionStart: start, selectionEnd: end } = event.currentTarget
    if (readOnly || start !== end || event.nativeEvent.isComposing) return false
    if (event.metaKey || event.ctrlKey || event.altKey) return false
    const part = parts[index]
    const { text } = part
    const before = parts.slice(0, index)
    const after = parts.slice(index + 1)

    if (event.key === 'Enter' && event.shiftKey && !isCode(part)) {
      const lineStart = text.lastIndexOf('\n', start - 1) + 1
      const next = nextItem(text.slice(lineStart, start))
      if (next === '') return false
      if (next === null) event.currentTarget.setSelectionRange(lineStart, start)
      // The user can undo this, as it is the same as typed text.
      if (next === null) document.execCommand('delete')
      else flushSync(() => document.execCommand('insertText', false, `\n${next}`))
      // Only real typing scrolls to the cursor. A new focus does that too.
      event.currentTarget.blur()
      event.currentTarget.focus()
      return true
    }
    if (event.key === 'Enter') {
      const lineStart = text.lastIndexOf('\n', start - 1) + 1
      const fence = /^```([^`\s]*)$/.exec(text.slice(lineStart, start))
      if (!fence || !['\n', ''].includes(text.charAt(start))) return false
      const above = text.slice(0, Math.max(lineStart - 1, 0))
      const below = text.slice(start + 1)
      if (!isCode(part)) {
        // This line can end code that the user pasted. Then Enter sends the message.
        if ((above.match(/^```/gm) ?? []).length % 2) return false
        const code = { text: '', language: fence[1] }
        change([...before, { text: above }, code, { text: below }, ...after], index + 1, 0)
      } else if (!fence[1] && !below) {
        change([...before, { ...part, text: above }, ...after], index + 1, 0)
      } else {
        return false
      }
      return true
    }
    if (event.key === 'Backspace' && start === 0 && index > 0) {
      if (!isCode(part)) moveTo(index - 1, parts[index - 1].text.length)
      else if (text) return false
      else {
        const joined = [parts[index - 1].text, parts[index + 1].text].filter(Boolean).join('\n')
        const next = [...parts.slice(0, index - 1), { text: joined }, ...parts.slice(index + 2)]
        change(next, index - 1, parts[index - 1].text.length)
      }
      return true
    }
    if (event.shiftKey) return false
    if (event.key === 'ArrowUp' && start === 0 && index > 0) {
      moveTo(index - 1, parts[index - 1].text.length)
      return true
    }
    if (event.key === 'ArrowDown' && start === text.length && after.length) {
      moveTo(index + 1, 0)
      return true
    }
    return false
  }

  return (
    <div className={parts.length > 1 ? 'parts with-code' : 'parts'} ref={fields}>
      {parts.map((part, index) => {
        const formatted = !isCode(part) && hasFormat(part.text, index === 0)
        const gridArea = `${index + 1} / 1`
        return (
          <Fragment key={index}>
            {/* A text field has only one color, so this text shows in place of its own. */}
            {formatted && (
              <div className="draft" aria-hidden="true" style={{ gridArea }}>
                <DraftFormat text={part.text} first={index === 0} />
              </div>
            )}
            <textarea
              ref={index === current ? promptRef : undefined}
              className={isCode(part) ? 'code' : formatted ? 'formatted' : undefined}
              aria-label={isCode(part) ? 'Code' : 'Message'}
              aria-description={description}
              rows={1}
              style={{ gridArea }}
              placeholder={parts.length > 1 ? undefined : placeholder}
              spellCheck={isCode(part) ? false : undefined}
              value={part.text}
              readOnly={readOnly}
              onFocus={() => setFocused(index)}
              onChange={({ target }) =>
                onChange(parts.with(index, { ...part, text: target.value }))
              }
              onKeyDown={(event) => {
                // The arrows first bring back sent messages, then move between the parts.
                const arrow = event.key.startsWith('Arrow')
                if (!arrow && editParts(event, index)) return event.preventDefault()
                if (isCode(part) && event.key === 'Enter' && !event.metaKey) return
                onKeyDown(event)
                if (arrow && !event.defaultPrevented && editParts(event, index)) event.preventDefault()
              }}
            />
          </Fragment>
        )
      })}
    </div>
  )
}
