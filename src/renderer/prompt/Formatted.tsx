import type { ReactNode } from 'react'
import { Link } from '../chat/Markdown'

interface Piece {
  kind: 'text' | 'mention' | 'link' | 'code' | 'bold' | 'italic'
  text: string
  // The Markdown sign before and after the text, for example **.
  sign: string
}

const patterns = {
  // A file, for example @src/login.ts.
  mention: /(?<!\S)@(?:"[^"\n]+"|[\w./~-]*[\w/])/,
  code: /`[^`\n]+`/,
  bold: /\*\*(?=\S)[^\n]*?[^\s*]\*\*/,
  // Not a multiplication or a file pattern, such as 2*3*4 or *.ts.
  italic: /(?<![^\s(["'])\*(?=[^\s*.])[^*\n]*?(?<=\S)\*(?![\w*])/,
  // A web link ends before punctuation, and before a bracket that it does not open.
  link: /\bhttps?:\/\/(?:\([^\s()<>"`]*\)|[^\s()<>"`])*(?:\([^\s()<>"`]*\)|[^\s()<>"`.,:;!?'*\]}])/i
}
const signs = { mention: '', code: '`', bold: '**', italic: '*', link: '' }
const anyPiece = new RegExp(
  Object.entries(patterns).map(([kind, { source }]) => `(?<${kind}>${source})`).join('|'),
  'gi'
)

const listItem = /^([ \t]*)([-*+]|\d+[.)])([ \t]+)/
const heading = /^#{1,6} +(?=\S)/
// A command or a skill can only start the prompt, for example /ship or $ship.
const command = /^[/$][a-z][\w:-]*(?!\S)/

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

export function hasFormat(text: string, first: boolean) {
  return (
    (first && command.test(text)) ||
    toPieces(text).some(({ kind }) => kind !== 'text') ||
    text.split('\n').some((line) => listItem.test(line) || heading.test(line))
  )
}

// Shows each character of the text, so that each one keeps its place in the text field.
export function DraftFormat({ text, first }: { text: string; first: boolean }) {
  const inline = (text: string): ReactNode =>
    toPieces(text).map(({ kind, text, sign }, index) =>
      kind === 'text' ? (
        text
      ) : (
        <span key={index} className={`draft-${kind}`}>
          {sign && <span className="draft-sign">{sign}</span>}
          {kind === 'bold' || kind === 'italic' ? inline(text) : text}
          {sign && <span className="draft-sign">{sign}</span>}
        </span>
      )
    )
  return text.split('\n').map((line, index) => {
    const item = listItem.exec(line)
    const title = heading.exec(line)?.[0]
    const name = first && index === 0 ? command.exec(line)?.[0] : undefined
    const start = item?.[0] ?? title ?? name ?? ''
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
        {name && <span className="draft-mention">{name}</span>}
        {title ? <span className="draft-bold">{rest}</span> : rest}
      </span>
    )
  })
}

function SentPieces({ text }: { text: string }): ReactNode {
  return toPieces(text).map(({ kind, text }, index) => {
    if (kind === 'text') return text
    if (kind === 'mention') return <span key={index} className="sent-mention">{text}</span>
    if (kind === 'link') return <Link key={index} href={text}>{text}</Link>
    if (kind === 'code') return <code key={index}>{text}</code>
    const inside = <SentPieces text={text} />
    return kind === 'bold' ? <strong key={index}>{inside}</strong> : <em key={index}>{inside}</em>
  })
}

// Each line stays a line, as the user typed it. Markdown can join lines and change other text.
export function SentFormat({ text, first }: { text: string; first: boolean }) {
  return (
    <div>
      {text.split('\n').map((line, index) => {
        const item = listItem.exec(line)
        const title = heading.exec(line)?.[0] ?? ''
        if (!item) {
          const name = (first && index === 0 && command.exec(line)?.[0]) || ''
          const pieces = <SentPieces text={line.slice(title.length + name.length)} />
          return (
            <div key={index}>
              {name && <span className="sent-mention">{name}</span>}
              {title ? <strong>{pieces}</strong> : line ? pieces : <br />}
            </div>
          )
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
  const item = listItem.exec(line)
  if (!item) return ''
  if (item[0] === line) return null
  const [, space, sign, gap] = item
  return space + sign.replace(/\d+/, (number) => String(Number(number) + 1)) + gap
}
