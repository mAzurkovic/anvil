import { all, createLowlight } from 'lowlight'
import { createContext, memo, useContext, useEffect, useState, type ReactNode } from 'react'
import { ChangeBox } from './Action'
import { Markdown } from './Markdown'
import { Resizer, type Size } from '../ui/Resizer'
import { IconButton } from '../ui/buttons'

export interface OpenFile {
  item: Pick<ToolItem, 'id' | 'summary'>
  // The name in the message, when a message names the file.
  name?: string
  view: 'File' | 'Changes'
}

export type OpenFileHandler = (item: OpenFile['item'], name?: string) => void

export const PanelSize = createContext<Size | null>(null)

const lowlight = createLowlight(all)

type CodeNode = ReturnType<typeof lowlight.highlight>['children'][number]

function renderNode(node: CodeNode, index: number): ReactNode {
  if (node.type === 'text') return node.value
  if (node.type !== 'element') return null
  const classes = node.properties.className as string[]
  return <span key={index} className={classes.join(' ')}>{node.children.map(renderNode)}</span>
}

const Code = memo(function Code({ name, text }: { name: string; text: string }) {
  const language = name.toLowerCase().split(/[/.]/).at(-1)!
  const count = text.replace(/\n$/, '').split('\n').length
  return (
    <div className="file-code">
      <pre className="line-numbers" aria-hidden="true">
        {Array.from({ length: count }, (_, index) => index + 1).join('\n')}
      </pre>
      <pre>
        {lowlight.registered(language)
          ? lowlight.highlight(language, text).children.map(renderNode)
          : text}
      </pre>
    </div>
  )
})

function FileView({ sessionId, file, finished, front }: {
  sessionId: string
  file: OpenFile
  finished: number
  front: boolean
}) {
  const [content, setContent] = useState<FileContent>()
  const { id, summary } = file.item

  useEffect(() => {
    if (!front) return
    let current = true
    window.anvil.readFile(sessionId, id, file.name).then((loaded) => {
      if (current) setContent(loaded)
    })
    return () => {
      current = false
    }
  }, [sessionId, file, finished, front])

  if (content?.problem) return <p>{content.problem}</p>
  if (content?.picture) return <img src={content.picture} alt={summary} />
  if (content?.text === undefined) return null
  if (/\.(md|markdown)$/i.test(summary)) {
    return <div className="answer"><Markdown text={content.text} /></div>
  }
  return <Code name={summary} text={content.text} />
}

function ChangesView({ items, name }: { items: ToolItem[]; name: string }) {
  const changes = items.flatMap((item) => (item.summary === name && item.changes) || [])
  return changes.length ? <ChangeBox changes={changes} /> : <p>No changes in this session.</p>
}

export function FilePanel({ sessionId, items, file, front, onShow, onClose }: {
  sessionId: string
  items: Item[]
  file: OpenFile
  front: boolean
  onShow: (file: OpenFile) => void
  onClose: () => void
}) {
  const size = useContext(PanelSize)!
  const { item, view } = file
  const actions = items.filter((other) => other.kind === 'tool')

  return (
    <section className="file-panel" aria-label="File panel" style={{ width: size.width }}>
      <Resizer label="File panel width" size={size} fromRight />
      <div className="file-panel-bar">
        <span className="path">{item.summary}</span>
        {(['File', 'Changes'] as const).map((name) => (
          <button
            key={name}
            type="button"
            className="file-view-button"
            aria-pressed={view === name}
            onClick={() => onShow({ ...file, view: name })}
          >
            {name}
          </button>
        ))}
        <IconButton className="close" label="Close file panel" onClick={onClose}>
          <path d="M4 4l8 8M12 4l-8 8" />
        </IconButton>
      </div>
      <div className="file-view" key={`${view} ${item.summary}`} tabIndex={0}>
        {view === 'File' ? (
          <FileView
            sessionId={sessionId}
            file={file}
            finished={actions.filter(({ state }) => state !== 'running').length}
            front={front}
          />
        ) : (
          <ChangesView items={actions} name={item.summary} />
        )}
      </div>
    </section>
  )
}
