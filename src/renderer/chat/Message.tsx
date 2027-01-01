import { useMemo } from 'react'
import { Pictures } from '../prompt/Pictures'
import { SentText } from '../prompt/PromptText'
import { CloseButton } from '../ui/buttons'
import type { OpenFileHandler } from './FilePanel'
import { Files, Markdown, type MessageFiles } from './Markdown'

export function Message({ sessionId, item, onOpenFile }: {
  sessionId: string
  item: TextItem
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
