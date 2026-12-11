import { useState } from 'react'
import BookingWizard from './components/BookingWizard.jsx'
import ChatAssistant from './components/ChatAssistant.jsx'
import MyAppointments from './components/MyAppointments.jsx'

const TABS = [
  { id: 'chat', label: 'Chat assistant', Component: ChatAssistant },
  { id: 'book', label: 'Book step by step', Component: BookingWizard },
  { id: 'mine', label: 'My appointments', Component: MyAppointments },
]

export default function App() {
  const [active, setActive] = useState('chat')

  return (
    <div className="app">
      <header className="app-header">
        <h1>Clinic appointments</h1>
        <p>Tell us what's bothering you and we'll find the right doctor and a time that suits you.</p>
      </header>

      <nav className="tabs" role="tablist">
        {TABS.map((tab) => (
          <button
            key={tab.id}
            role="tab"
            aria-selected={active === tab.id}
            className={active === tab.id ? 'tab active' : 'tab'}
            onClick={() => setActive(tab.id)}
          >
            {tab.label}
          </button>
        ))}
      </nav>

      {/* Keep every tab mounted so chat history and wizard progress survive tab switches. */}
      {TABS.map(({ id, Component }) => (
        <main key={id} className="panel" hidden={active !== id}>
          <Component />
        </main>
      ))}
    </div>
  )
}
