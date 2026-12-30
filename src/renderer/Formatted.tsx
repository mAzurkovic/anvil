import type { ReactNode } from 'react'
import { Link } from './Markdown'

interface Piece {
  kind: 'text' | 'link' | 'code' | 'bold' | 'italic'
  text: string
  // The Markdown sign before and after the text, for example **.
  sign: string
}

const patterns = {
  code: /`[^`\n]+`/,
  bold: /\*\*(?=\S)[^\n]*?[^\s*]\*\*/,
  // Not a multiplication or a file pattern, such as 2*3*4 or *.ts.
  italic: /(?<![^\s(["'])\*(?=[^\s*.])[^*\n]*?(?<=\S)\*(?![\w*])/,
  // A web link ends before punctuation, and before a bracket that it does not open.
  link: /\bhttps?:\/\/(?:\([^\s()<>"`]*\)|[^\s()<>"`])*(?:\([^\s()<>"`]*\)|[^\s()<>"`.,:;!?'*\]}])/i
}
const signs = { code: '`', bold: '**', italic: '*', link: '' }
const anyPiece = new RegExp(
  Object.entries(patterns).map(([kind, { source }]) => `(?<${kind}>${source})`).join('|'),
  'gi'
)

const listItem = /^([ \t]*)([-*+]|\d+[.)])([ \t]+)(?=\S)/
const heading = /^#{1,6} +(?=\S)/

function toPieces(text: string) {
  const pieces: Piece[] = []
  let end = 0
  for (const match of text.matchAll(anyPiece)) {
    const [kind, found] = Object.entries(match.groups!).find(([, found]) => found)! as [
      keyof typeof signs,
      string
    ]
    const sign = signs[kind]
    pieces.push({ kind: 'text', text: text.slice(end, match.index), sign: '' })
    pieces.push({ kind, text: found.slice(sign.length, found.length - sign.length), sign })
    end = match.index + found.length
  }
  return [...pieces, { kind: 'text', text: text.slice(end), sign: '' }].filter(({ text }) => text) as Piece[]
}

export function hasFormat(text: string) {
  return (
    toPieces(text).some(({ kind }) => kind !== 'text') ||
    text.split('\n').some((line) => listItem.test(line) || heading.test(line))
  )
}

// Shows each character of the text, so that each one keeps its place in the text field.
export function DraftFormat({ text }: { text: string }) {
  const inline = (text: string): ReactNode =>
    toPieces(text).map(({ kind, text, sign }, index) =>
      kind === 'text' ? (
        text
      ) : (
        <span key={index} className={`draft-${kind}`}>
          {sign && <span className="draft-sign">{sign}</span>}
          {kind === 'code' || kind === 'link' ? text : inline(text)}
          {sign && <span className="draft-sign">{sign}</span>}
        </span>
      )
    )
  return text.split('\n').map((line, index) => {
    const item = listItem.exec(line)
    const title = heading.exec(line)?.[0]
    const start = item?.[0] ?? title ?? ''
    const rest = inline(line.slice(start.length))
    return (
      <span key={index}>
        {index > 0 && '\n'}
        {item && (
          <>
            {item[1]}
            <span className={/\d/.test(item[2]) ? 'draft-number' : 'draft-bullet'}>{item[2]}</span>
            {item[3]}
          </>
        )}
        {title && <span className="draft-sign">{title}</span>}
        {title ? <span className="draft-bold">{rest}</span> : rest}
      </span>
    )
  })
}

function SentPieces({ text }: { text: string }): ReactNode {
  return toPieces(text).map(({ kind, text }, index) => {
    if (kind === 'text') return text
    if (kind === 'link') return <Link key={index} href={text}>{text}</Link>
    if (kind === 'code') return <code key={index}>{text}</code>
    const inside = <SentPieces text={text} />
    return kind === 'bold' ? <strong key={index}>{inside}</strong> : <em key={index}>{inside}</em>
  })
}

// Each line stays a line, as the user typed it. Markdown can join lines and change other text.
export function SentFormat({ text }: { text: string }) {
  return (
    <div>
      {text.split('\n').map((line, index) => {
        const item = listItem.exec(line)
        const title = heading.exec(line)?.[0] ?? ''
        if (!item) {
          const pieces = <SentPieces text={line.slice(title.length)} />
          return <div key={index}>{title ? <strong>{pieces}</strong> : line ? pieces : <br />}</div>
        }
        const [start, space, sign] = item
        return (
          <div key={index} className="sent-item">
            <span>{space}{/\d/.test(sign) ? sign : '•'} </span>
            <span><SentPieces text={line.slice(start.length)} /></span>
          </div>
        )
      })}
    </div>
  )
}

// The start of the next line after Shift and Enter in a list. Null ends the list.
export function nextItem(line: string) {
  const empty = /^[ \t]*([-*+]|\d+[.)])[ \t]+$/.test(line)
  if (empty) return null
  const item = listItem.exec(line)
  if (!item) return ''
  const [, space, sign, gap] = item
  return space + sign.replace(/\d+/, (number) => String(Number(number) + 1)) + gap
}
