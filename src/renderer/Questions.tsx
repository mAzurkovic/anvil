import { useState, type MouseEvent } from 'react'

// Claude Code reads this text as a question without an answer.
const NO_ANSWER = '[No preference]'

export function Questions({ sessionId, item, questions }: {
  sessionId: string
  item: ApprovalItem
  questions: Question[]
}) {
  const [selected, setSelected] = useState<string[][]>(questions.map(() => []))
  const [others, setOthers] = useState(questions.map(() => ''))
  const oneClick = questions.length === 1 && !questions[0].multiSelect
  const answers = questions.map((_, index) =>
    [...selected[index], others[index].trim()].filter(Boolean).join(', ')
  )
  const complete = answers.every(Boolean)

  function send(answers: string[]) {
    const byQuestion = questions.map(({ question }, index) => [question, answers[index]])
    window.anvil.answer(sessionId, item.id, true, Object.fromEntries(byQuestion))
  }

  function select(event: MouseEvent, index: number, label: string) {
    if (event.detail > 1) return
    if (oneClick) return send([label])
    const { multiSelect, options } = questions[index]
    const next = new Set(selected[index]).symmetricDifference(new Set([label]))
    const labels = multiSelect
      ? options.map(({ label }) => label).filter((label) => next.has(label))
      : [label]
    setSelected(selected.with(index, labels))
    if (!multiSelect) setOthers(others.with(index, ''))
  }

  function write(index: number, text: string) {
    setOthers(others.with(index, text))
    if (!questions[index].multiSelect) setSelected(selected.with(index, []))
  }

  return (
    <form
      className="approval questions"
      aria-label={item.title}
      onSubmit={(event) => {
        event.preventDefault()
        if (complete) send(answers)
      }}
    >
      {questions.map(({ question, options, multiSelect }, index) => (
        <fieldset key={index}>
          <legend className="approval-title">{question}</legend>
          {multiSelect && <div className="question-hint">Select one or more.</div>}
          {options.map(({ label, description }) => (
            <button
              key={label}
              type="button"
              className="choice"
              aria-pressed={oneClick ? undefined : selected[index].includes(label)}
              onClick={(event) => select(event, index, label)}
            >
              <span className="choice-label">{label}</span>
              {description && <span className="choice-description">{description}</span>}
            </button>
          ))}
          <input
            type="text"
            aria-label={`Other answer: ${question}`}
            placeholder="Other answer"
            value={others[index]}
            onChange={({ target }) => write(index, target.value)}
          />
        </fieldset>
      ))}
      <div className="approval-buttons">
        <button type="submit" className="allow" disabled={!complete}>Answer</button>
        <button
          type="button"
          onClick={({ detail }) => detail < 2 && send(questions.map(() => NO_ANSWER))}
        >
          Skip
        </button>
      </div>
    </form>
  )
}
