import { useEffect, useRef, useState, type KeyboardEvent, type MouseEvent } from 'react'

const emptyAnswer: QuestionAnswer = { selected: [], other: '', skipped: false }

function isComplete(answer: QuestionAnswer) {
  return answer.skipped || answer.selected.length > 0 || answer.other.trim() !== ''
}

export function Questions({ sessionId, items }: { sessionId: string; items: ApprovalItem[] }) {
  const entries = items.flatMap((item) =>
    (item.questions ?? []).map((question, questionIndex) => ({
      key: `${item.id}:${questionIndex}`,
      itemId: item.id,
      questionIndex,
      question
    }))
  )
  const [answersByKey, setAnswersByKey] = useState<Record<string, QuestionAnswer>>({})
  const [cursor, setCursor] = useState(() => ({ key: entries[0].key, index: 0 }))
  const previousKeys = useRef(new Set(entries.map(({ key }) => key)))

  const foundIndex = entries.findIndex(({ key }) => key === cursor.key)
  const hasOverlap = entries.some(({ key }) => previousKeys.current.has(key))
  const index =
    foundIndex >= 0 ? foundIndex : hasOverlap ? Math.min(cursor.index, entries.length - 1) : 0
  const entry = entries[index]

  const entryKeys = entries.map(({ key }) => key).join(',')

  useEffect(() => {
    previousKeys.current = new Set(entries.map(({ key }) => key))
    if (cursor.key !== entry.key || cursor.index !== index) {
      setCursor({ key: entry.key, index })
    }
  }, [entryKeys, cursor.key, cursor.index, entry.key, index])

  const multi = entries.length > 1
  const isFirst = index === 0
  const isLast = index === entries.length - 1
  const oneClick = !multi && !entry.question.multiSelect
  const answerOf = (key: string) => answersByKey[key] ?? emptyAnswer
  const answer = answerOf(entry.key)
  const allComplete = entries.every(({ key }) => isComplete(answerOf(key)))

  function moveTo(nextIndex: number) {
    setCursor({ key: entries[nextIndex].key, index: nextIndex })
  }

  function submit(map: Record<string, QuestionAnswer>) {
    const replies: QuestionReply[] = items.map((item) => ({
      itemId: item.id,
      answers: (item.questions ?? []).map(
        (_, questionIndex) => map[`${item.id}:${questionIndex}`] ?? emptyAnswer
      )
    }))
    window.anvil.answerQuestions(sessionId, replies)
  }

  function select(event: MouseEvent, label: string) {
    if (oneClick) {
      if (event.detail > 1) return
      return submit({ ...answersByKey, [entry.key]: { selected: [label], other: '', skipped: false } })
    }
    const { multiSelect, options } = entry.question
    if (multiSelect) {
      const toggled = new Set(answer.selected).symmetricDifference(new Set([label]))
      const labels = options.map((option) => option.label).filter((name) => toggled.has(name))
      setAnswersByKey((current) => ({
        ...current,
        [entry.key]: { ...(current[entry.key] ?? emptyAnswer), selected: labels, skipped: false }
      }))
      return
    }
    setAnswersByKey((current) => ({
      ...current,
      [entry.key]: { selected: [label], other: '', skipped: false }
    }))
    if (!isLast) moveTo(index + 1)
  }

  function write(text: string) {
    setAnswersByKey((current) => {
      const prior = current[entry.key] ?? emptyAnswer
      return {
        ...current,
        [entry.key]: {
          selected: entry.question.multiSelect ? prior.selected : [],
          other: text,
          skipped: false
        }
      }
    })
  }

  function skip(event: MouseEvent) {
    const next = { ...answersByKey, [entry.key]: { selected: [], other: '', skipped: true } }
    if (!multi) {
      if (event.detail > 1) return
      return submit(next)
    }
    setAnswersByKey(next)
    if (!isLast) return moveTo(index + 1)
    const unanswered = entries.findIndex(({ key }) => !isComplete(next[key] ?? emptyAnswer))
    if (unanswered === -1) submit(next)
    else moveTo(unanswered)
  }

  function onInputKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key !== 'Enter' || event.nativeEvent.isComposing) return
    event.preventDefault()
    if (!isComplete(answer)) return
    if (!isLast) moveTo(index + 1)
    else if (allComplete) submit(answersByKey)
  }

  const { question, options, multiSelect, allowOther, secret } = entry.question
  const showOther = allowOther !== false || options.length === 0

  return (
    <form
      className="approval questions"
      aria-label={items[0].title}
      onSubmit={(event) => {
        event.preventDefault()
        if (allComplete) submit(answersByKey)
      }}
    >
      <fieldset key={entry.key}>
        <legend>
          <span className="approval-title">{question}</span>
          {multi && <span className="question-count">{index + 1}/{entries.length}</span>}
        </legend>
        {multiSelect && <div className="question-hint">Select one or more.</div>}
        {answer.skipped && <div className="question-hint">Skipped</div>}
        {options.map(({ label, description }) => (
          <button
            key={label}
            type="button"
            className="choice"
            aria-pressed={!oneClick || answer.selected.length > 0 ? answer.selected.includes(label) : undefined}
            onClick={(event) => select(event, label)}
          >
            <span className="choice-label">{label}</span>
            {description && <span className="choice-description">{description}</span>}
          </button>
        ))}
        {showOther && (
          <input
            type={secret ? 'password' : 'text'}
            aria-label={options.length ? `Other answer: ${question}` : question}
            placeholder={options.length ? 'Other answer' : 'Your answer'}
            value={answer.other}
            onChange={({ target }) => write(target.value)}
            onKeyDown={onInputKeyDown}
          />
        )}
      </fieldset>
      <div className="approval-buttons">
        {multi && (
          <div className="question-group">
            <button type="button" disabled={isFirst} onClick={() => moveTo(index - 1)}>
              Back
            </button>
            <button type="button" disabled={isLast} onClick={() => moveTo(index + 1)}>
              Next
            </button>
          </div>
        )}
        <div className="question-group question-submit">
          <button
            type="button"
            className={answer.skipped ? 'skipped' : undefined}
            aria-pressed={multi || answer.skipped ? answer.skipped : undefined}
            onClick={skip}
          >
            Skip
          </button>
          <button type="submit" className="allow" disabled={!allComplete}>
            Answer
          </button>
        </div>
      </div>
    </form>
  )
}
