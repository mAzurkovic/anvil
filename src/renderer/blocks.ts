import remarkGfm from 'remark-gfm'
import remarkParse from 'remark-parse'
import { unified } from 'unified'

const MIN_PART_LENGTH = 2000

const parser = unified().use(remarkParse).use(remarkGfm)

function startsOf(text: string) {
  return parser.parse(text).children.map(({ position }) => {
    const { offset, column } = position!.start
    return offset! - column + 1
  })
}

export interface Blocks {
  text: string
  starts: number[]
}

// Later text can change only the last two blocks, so a longer text parses only those again.
export function splitBlocks(text: string, last?: Blocks): Blocks {
  // A definition can change each other block.
  if (text.includes(']:')) return { text, starts: [0] }
  const kept = last && last.starts.length > 2 && text.startsWith(last.text) ? last.starts.slice(0, -2) : []
  const from = kept.length ? last!.starts[kept.length] : 0
  const starts = startsOf(text.slice(from)).map((start) => start + from)
  return { text, starts: [...kept, ...starts] }
}

export function blockTexts({ text, starts }: Blocks) {
  // Each part has a cost to start, so short blocks go together.
  const parts = starts.slice(0, 1)
  for (const start of starts) if (start - parts.at(-1)! >= MIN_PART_LENGTH) parts.push(start)
  return parts.map((start, index) => text.slice(start, parts[index + 1]))
}
