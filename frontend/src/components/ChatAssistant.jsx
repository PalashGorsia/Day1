import { useEffect, useRef, useState } from 'react'
import { api } from '../api.js'

const GREETING = {
  role: 'assistant',
  content: "Hi! What would you like to see a doctor about? You can describe your symptoms, e.g. \"itchy rash on my arm\".",
}

export default function ChatAssistant() {
  const [sessionId, setSessionId] = useState(() => crypto.randomUUID())
  const [messages, setMessages] = useState([GREETING])
  const [input, setInput] = useState('')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const endRef = useRef(null)

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth' })
  }, [messages, loading])

  async function send(event) {
    event.preventDefault()
    const text = input.trim()
    if (!text || loading) return

    setMessages((prev) => [...prev, { role: 'user', content: text }])
    setInput('')
    setError('')
    setLoading(true)
    try {
      const { reply } = await api.chat(sessionId, text)
      setMessages((prev) => [...prev, { role: 'assistant', content: reply }])
    } catch (err) {
      setError(err.message)
    } finally {
      setLoading(false)
    }
  }

  function reset() {
    setSessionId(crypto.randomUUID())
    setMessages([GREETING])
    setError('')
  }

  return (
    <section className="chat">
      <div className="chat-log" aria-live="polite">
        {messages.map((m, i) => (
          <div key={i} className={`bubble ${m.role}`}>
            {m.content}
          </div>
        ))}
        {loading && <div className="bubble assistant muted">Thinking…</div>}
        <div ref={endRef} />
      </div>

      {error && <p className="error">{error}</p>}

      <form className="chat-input" onSubmit={send}>
        <input
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder="Type your message…"
          aria-label="Message"
          disabled={loading}
          autoFocus
        />
        <button type="submit" disabled={loading || !input.trim()}>
          Send
        </button>
        <button type="button" className="secondary" onClick={reset} disabled={loading}>
          New chat
        </button>
      </form>
    </section>
  )
}
