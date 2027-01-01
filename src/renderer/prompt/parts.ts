export interface Part {
  text: string
  // The word after ``` when the part is code, for example "ts". It can be empty.
  language?: string
}

export const isCode = ({ language }: Part) => language !== undefined

// Always starts and ends with normal text, so the user can type before and after code.
export function toParts(text: string): Part[] {
  const parts: Part[] = []
  let end = 0
  for (const match of text.matchAll(/^(`{3,})([^`\n]*)\n(?:([\s\S]*?)\n)?\1$/gm)) {
    parts.push({ text: text.slice(end, match.index).replace(/\n$/, '') })
    parts.push({ text: match[3] ?? '', language: match[2] })
    end = match.index + match[0].length + 1
  }
  return [...parts, { text: text.slice(end) }]
}

export function toText(parts: Part[]) {
  return parts
    .filter(({ text }) => text)
    .map(({ text, language }) => {
      if (language === undefined) return text
      const longest = Math.max(2, ...(text.match(/`+/g) ?? []).map(({ length }) => length))
      const fence = '`'.repeat(longest + 1)
      return `${fence}${language}\n${text}\n${fence}`
    })
    .join('\n')
}

// Text that would change on the way back stays as it is.
export function toDraft(text: string): Part[] {
  const parts = toParts(text)
  return toText(parts) === text ? parts : [{ text }]
}
