import { all } from 'lowlight'
import { createContext, memo, useContext, useRef, type ComponentProps } from 'react'
import ReactMarkdown, { type Components } from 'react-markdown'
import rehypeHighlight from 'rehype-highlight'
import remarkGfm from 'remark-gfm'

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

export const Markdown = memo(function Markdown({ text }: { text: string }) {
  return (
    <ReactMarkdown
      remarkPlugins={[remarkGfm]}
      rehypePlugins={[[rehypeHighlight, { languages: all }]]}
      components={components}
      urlTransform={(url) => url}
    >
      {text}
    </ReactMarkdown>
  )
})
