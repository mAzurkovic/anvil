import { memo } from 'react'

const lineClasses: Record<string, string> = { '+': 'added', '-': 'removed' }

function result({ state, lines }: ToolItem) {
  if (lines === undefined) return state
  return lines === 1 ? '1 line' : `${lines} lines`
}

function ChangeBox({ changes }: { changes: Change[] }) {
  return (
    <div className="action-box">
      {changes.map(({ lines }, index) => (
        <pre key={index}>
          {lines.map((line, index) => (
            <div key={index} className={lineClasses[line[0]]}>{line}</div>
          ))}
        </pre>
      ))}
    </div>
  )
}

export const Action = memo(function Action({ item }: { item: ToolItem }) {
  const line = (
    <>
      <span className="action-name">{item.name}</span>
      {item.summary && <span className="action-summary">{item.summary}</span>}
      <span className="action-result">{result(item)}</span>
    </>
  )
  const output = item.output && <div className="action-box"><pre>{item.output}</pre></div>
  const changes = item.changes?.length ? <ChangeBox changes={item.changes} /> : null

  if (item.state === 'done' && output && !changes) {
    return (
      <details className="action">
        <summary className="action-line">{line}</summary>
        {output}
      </details>
    )
  }
  return (
    <div className="action">
      <div className="action-line">{line}</div>
      {changes ?? output}
    </div>
  )
})
