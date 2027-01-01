import { useEffect, useMemo, useState } from 'react'
import { Pictures } from '../prompt/Pictures'
import { SentText } from '../prompt/PromptText'
import { shownRemaining } from '../time'
import { CloseButton } from '../ui/buttons'
import type { OpenFileHandler } from './FilePanel'
import { Files, Markdown, type MessageFiles } from './Markdown'

function LimitNotice({ sessionId, item, canContinue }: {
  sessionId: string
  item: TextItem
  canContinue: boolean
}) {
  const resetsAt = item.limit?.resetsAt ?? null
  const [now, setNow] = useState(Date.now)

  useEffect(() => {
    if (resetsAt === null) return
    const left = resetsAt - Date.now()
    if (left <= 0) {
      if (now < resetsAt) setNow(Date.now())
      return
    }
    const step = left <= 120_000 ? Math.min(left, 1_000) : Math.min(left, 15_000)
    const timer = setTimeout(() => setNow(Date.now()), step)
    return () => clearTimeout(timer)
  }, [resetsAt, now])

  const ready = resetsAt === null || now >= resetsAt
  const showContinue = canContinue && ready
  const showFooter = resetsAt !== null || showContinue

  return (
    <div className="notice" role="alert">
      <div className="notice-body">
        <span>{item.text}</span>
        {showFooter && (
          <div className="notice-footer">
            {resetsAt !== null && (
              <span className="notice-reset">
                {ready ? 'Limit reset.' : `Resets in ${shownRemaining(resetsAt, now)}`}
              </span>
            )}
            {showContinue && (
              <button
                type="button"
                className="notice-continue"
                onClick={() => window.anvil.send(sessionId, 'Continue')}
              >
                Continue
              </button>
            )}
          </div>
        )}
      </div>
      <CloseButton label="Dismiss" onClick={() => window.anvil.removeNotice(sessionId, item.id)} />
    </div>
  )
}

export function Message({ sessionId, item, canContinue = false, onOpenFile }: {
  sessionId: string
  item: TextItem
  canContinue?: boolean
  onOpenFile: OpenFileHandler
}) {
  const { id } = item
  const files = useMemo<MessageFiles>(
    () => ({
      find: (name) => window.anvil.findFile(sessionId, id, name),
      open: (summary, name) => onOpenFile({ id, summary }, name)
    }),
    [sessionId, id, onOpenFile]
  )

  if (item.kind === 'user') {
    return (
      <div className="prompt">
        {item.pictures?.length ? <Pictures ids={item.pictures} /> : null}
        <SentText text={item.text} />
      </div>
    )
  }
  if (item.kind === 'notice') {
    if (item.limit) return <LimitNotice sessionId={sessionId} item={item} canContinue={canContinue} />
    return (
      <div className="notice" role="alert">
        <span>{item.text}</span>
        <CloseButton label="Dismiss" onClick={() => window.anvil.removeNotice(sessionId, item.id)} />
      </div>
    )
  }
  if (item.kind === 'info') return <div className="info">{item.text}</div>
  return (
    <Files value={files}>
      <div className="answer"><Markdown text={item.text} /></div>
    </Files>
  )
}
