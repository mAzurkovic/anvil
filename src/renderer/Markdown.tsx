import { all } from 'lowlight'
import { createContext, Fragment, memo, useContext, useRef, type ComponentProps } from 'react'
import ReactMarkdown, { type Components } from 'react-markdown'
import rehypeHighlight from 'rehype-highlight'
import remarkGfm from 'remark-gfm'
import { blockTexts, splitBlocks, type Blocks } from './blocks'

const InsideLink = createContext(false)

export function Link({ href, children }: ComponentProps<'a'>) {
  if (!href || !/^https?:\/\//i.test(href)) return children
  return (
    <a
      href={href}
      target="_blank"
      onClick={(event) => {
        event.preventDefault()
        window.open(href)
      }}
    >
      <InsideLink value={true}>{children}</InsideLink>
    </a>
  )
}

function Image({ src, alt }: ComponentProps<'img'>) {
  const text = alt || src
  return useContext(InsideLink) ? text : <Link href={src}>{text}</Link>
}

function CodeBlock({ children }: ComponentProps<'pre'>) {
  const block = useRef<HTMLPreElement>(null)
  return (
    <div className="code-block">
      <pre ref={block}>{children}</pre>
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
