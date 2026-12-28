import { useEffect, useState } from 'react'

const REPLY_TIMEOUT_MS = 5000

async function connect() {
  try {
    const timeout = new Promise<never>((_, reject) =>
      setTimeout(() => reject(new Error('No reply in 5 seconds')), REPLY_TIMEOUT_MS)
    )
    const reply = await Promise.race([window.anvil.getState(), timeout])
    if (
      reply.type === 'state' &&
      Array.isArray(reply.workspaces) &&
      Array.isArray(reply.sessions)
    ) {
      return 'Connected'
    }
  } catch (error) {
    console.error(error)
  }
  return 'Anvil cannot connect to the app process.'
}

export function App() {
  const [status, setStatus] = useState('')

  useEffect(() => {
    connect().then(setStatus)
  }, [])

  return <p role="status">{status}</p>
}
