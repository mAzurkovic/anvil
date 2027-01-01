import { agentName } from '../ui/ProviderIcon'
import { Markdown } from './Markdown'

export function toSideQuestion(text: string) {
  return /^\/btw\s+(\S.*)$/s.exec(text)?.[1].trim()
}

export function SideQuestion({ agent, item: { question, state, text } }: { agent: Agent; item: SideItem }) {
  return (
    <section className="side" aria-label="Side question">
      <div className="side-label">Side question. {agentName(agent)} does not remember it.</div>
      <div className="side-question">{question}</div>
      <div role="status">
        {state === 'running' && <span className="info">Answering</span>}
        {state === 'done' && <div className="answer"><Markdown text={text} /></div>}
        {state === 'failed' && <span className="side-failed">No answer: {text}</span>}
      </div>
    </section>
  )
}
