import { useState } from 'react'
import Dashboard from './pages/Dashboard'
import History from './pages/History'
import Settings from './pages/Settings'
import { api } from './api'
import { usePolling } from './usePolling'

const TABS = [
  { id: 'home', label: 'Dashboard', icon: <path d="M3 11 12 3l9 8v9a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z" /> },
  { id: 'history', label: 'History', icon: <path d="M4 19V5M4 19h16M8 15l4-5 3 3 5-6" /> },
  { id: 'settings', label: 'Settings', icon: <><circle cx="12" cy="12" r="3" /><path d="M12 2v3M12 19v3M4.2 4.2l2.1 2.1M17.7 17.7l2.1 2.1M2 12h3M19 12h3M4.2 19.8l2.1-2.1M17.7 6.3l2.1-2.1" /></> },
]

export default function App() {
  const [tab, setTab] = useState('home')
  const [refreshKey, setRefreshKey] = useState(0)
  // The live reading is fetched once here (every 3 s) and shared by all pages.
  const { data: latest, error } = usePolling((s) => api.latest(s), 3000, [refreshKey])

  const online = latest?.online
  const statusText = error ? 'Server unreachable' : !latest ? 'Connecting…' : online ? 'Device online' : 'Device offline'

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand">
          <svg viewBox="0 0 24 24" className="brand__logo"><path d="M12 2C9 6.5 6 10 6 14a6 6 0 0 0 12 0c0-4-3-7.5-6-12z" /></svg>
          <div>
            <div className="brand__name">AquaSense</div>
            <div className="brand__sub">{latest?.demo ? "Live demo · simulated sensor" : "Home water tank"}</div>
          </div>
        </div>
        <div className={`conn ${error ? 'conn--err' : online ? 'conn--on' : 'conn--off'}`}>
          <span className="conn__dot" />{statusText}
        </div>
      </header>

      <main className="content">
        {error && !latest && (
          <div className="card empty-state">
            <div className="empty-state__icon">⚠️</div>
            <h2>Can't reach the server</h2>
            <p>Make sure the backend is running on your PC and your phone is on the same Wi-Fi.</p>
          </div>
        )}
        {!latest && !error && <div className="skeleton" />}
        {latest && tab === 'home' && <Dashboard latest={latest} onOpenHistory={() => setTab('history')} />}
        {latest && tab === 'history' && <History settings={latest.settings} />}
        {tab === 'settings' && <Settings onSaved={() => setRefreshKey((k) => k + 1)} />}
      </main>

      <nav className="tabbar">
        {TABS.map((t) => (
          <button key={t.id} className={tab === t.id ? 'active' : ''} onClick={() => setTab(t.id)}>
            <svg viewBox="0 0 24 24">{t.icon}</svg>
            <span>{t.label}</span>
          </button>
        ))}
      </nav>
    </div>
  )
}
