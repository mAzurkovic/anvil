import { memo, useLayoutEffect, useRef, useState } from 'react'
import { fileTools } from '../../shared/files'

const lineClasses: Record<string, string> = { '+': 'added', '-': 'removed' }

function result({ state, lines }: ToolItem) {
  if (lines === undefined) return state
  return lines === 1 ? '1 line' : `${lines} lines`
}

export function TextBox({ text }: { text: string }) {
  return <div className="action-box"><pre>{text}</pre></div>
}

export function ChangeBox({ changes }: { changes: Change[] }) {
  return (
    <div className="action-box">
      {changes.map(({ lines, file }, index) => (
        <pre key={index}>
          {file && <div className="change-file">{file}</div>}
          {lines.map((line, index) => (
            <div key={index} className={lineClasses[line[0]]}>{line}</div>
          ))}
        </pre>
      ))}
    </div>
  )
}

function Command({ text, full, onMeasure }: {
  text: string
  full: boolean
  onMeasure: (shortened: boolean) => void
}) {
  const command = useRef<HTMLSpanElement>(null)

  useLayoutEffect(() => {
    if (full) return
    const { current } = command
    const observer = new ResizeObserver(() =>
      onMeasure(current!.scrollHeight > current!.clientHeight)
    )
    observer.observe(current!)
    return () => observer.disconnect()
  }, [full, onMeasure])

  return (
    <span ref={command} className={`action-summary command${full ? ' full' : ''}`}>{text}</span>
  )
}

export const Action = memo(function Action({ item, open, grouped, onToggle, onOpenFile }: {
  item: ToolItem
  open: boolean
  grouped: boolean
  onToggle: (id: string, grouped: boolean) => void
  onOpenFile: (item: ToolItem) => void
}) {
  const [shortened, setShortened] = useState(false)
  const changes = item.changes?.length ? <ChangeBox changes={item.changes} /> : null
  const output = item.output && !changes ? <TextBox text={item.output} /> : null
  const hidden = grouped ? (changes ?? output) : item.state === 'done' ? output : null
  const command = item.description ? <TextBox text={item.summary} /> : null
  const canOpen = shortened || hidden !== null || command !== null

  const line = (
    <>
      <span className="action-name">{item.name}</span>
      {item.description ? (
        <span className="action-summary">{item.description}</span>
      ) : item.name === 'Bash' ? (
        <Command text={item.summary} full={open && canOpen} onMeasure={setShortened} />
      ) : (
        item.summary && (
          <span className="action-summary">
            {fileTools.includes(item.name) ? (
              <button
                type="button"
                className="file-name"
                onClick={(event) => {
                  event.stopPropagation()
                  onOpenFile(item)
                }}
              >
                {item.summary}
              </button>
            ) : (
              item.summary
            )}
          </span>
        )
      )}
      <span className="action-result">{result(item)}</span>
    </>
  )

  return (
    <div className={grouped ? 'action grouped' : 'action'}>
      {canOpen ? (
        <details open={open}>
          <summary
            className="action-line"
            onClick={(event) => {
              event.preventDefault()
              onToggle(item.id, grouped)
            }}
          >
            {line}
          </summary>
          {command}
          {hidden}
        </details>
      ) : (
        <div className="action-line">{line}</div>
      )}
      {hidden ? null : (changes ?? output)}
    </div>
  )
})
