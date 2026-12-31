import { all } from 'lowlight'
import { createContext, Fragment, memo, useContext, useEffect, useRef, useState, type ComponentProps, type ReactNode } from 'react'
import ReactMarkdown, { type Components } from 'react-markdown'
import rehypeHighlight from 'rehype-highlight'
import remarkGfm from 'remark-gfm'
import { blockTexts, splitBlocks, type Blocks } from './blocks'

// Text in a link or in a code block has no links of its own.
const NoLinks = createContext(false)

export interface MessageFiles {
  find: (name: string) => Promise<string | undefined>
  open: (path: string, name: string) => void
}

// Only a message of an agent has files that the user can open.
export const Files = createContext<MessageFiles | null>(null)

function FileLink({ name, children }: { name: string; children: ReactNode }) {
  const files = useContext(Files)
  const [path, setPath] = useState<string>()

  useEffect(() => {
    let current = true
    files?.find(name).then((found) => {
      if (current) setPath(found)
    })
    return () => {
      current = false
    }
  }, [files, name])

  if (!path) return children
  return (
    <button type="button" className="file-name" onClick={() => files!.open(path, name)}>
      {children}
    </button>
  )
}

function decodeAddress(address: string) {
  try {
    return decodeURI(address)
  } catch {
    return address
  }
}

export function Link({ href, children }: ComponentProps<'a'>) {
  if (!href) return children
  if (!/^https?:\/\//i.test(href)) {
    return (
      <FileLink name={decodeAddress(href)}>
        <NoLinks value={true}>{children}</NoLinks>
      </FileLink>
    )
  }
  return (
    <a
      href={href}
      target="_blank"
      onClick={(event) => {
        event.preventDefault()
        window.open(href)
      }}
    >
      <NoLinks value={true}>{children}</NoLinks>
    </a>
  )
}

function Image({ src, alt }: ComponentProps<'img'>) {
  const text = alt || src
  return useContext(NoLinks) ? text : <Link href={src}>{text}</Link>
}

function Code({ className, children }: ComponentProps<'code'>) {
  const code = <code className={className}>{children}</code>
  if (useContext(NoLinks) || typeof children !== 'string') return code
  return <FileLink name={children}>{code}</FileLink>
}

function CodeBlock({ children }: ComponentProps<'pre'>) {
  const block = useRef<HTMLPreElement>(null)
  return (
    <div className="code-block">
      <pre ref={block}><NoLinks value={true}>{children}</NoLinks></pre>
      <button
        type="button"
        onClick={() =>
          navigator.clipboard.writeText(block.current!.textContent.replace(/\n$/, ''))
        }
      >
        Copy
      </button>
    </div>
  )
}

const components: Components = {
  a: Link,
  code: Code,
  img: Image,
  pre: CodeBlock
}

// The plugin registers all languages when it starts, so it starts only once.
const highlight = rehypeHighlight({ languages: all })
const remarkPlugins = [remarkGfm]
const rehypePlugins = [() => highlight]

const Block = memo(function Block({ text }: { text: string }) {
  return (
    <ReactMarkdown
      remarkPlugins={remarkPlugins}
      rehypePlugins={rehypePlugins}
      components={components}
      urlTransform={(url) => url}
    >
      {text}
    </ReactMarkdown>
  )
})

export const Markdown = memo(function Markdown({ text }: { text: string }) {
  const blocks = useRef<Blocks>(undefined)
  blocks.current = splitBlocks(text, blocks.current)
  return blockTexts(blocks.current).map((block, index) => (
    <Fragment key={index}>{index > 0 && '\n'}<Block text={block} /></Fragment>
  ))
})
