import { useCallback, useEffect, useState } from 'react'
import Toasts from './components/Toasts'
import Alerts from './pages/Alerts'
import Dashboard from './pages/Dashboard'
import History from './pages/History'
import Settings from './pages/Settings'
import Usage from './pages/Usage'
import { api } from './api'
import { useStoredState, useTheme } from './preferences'
import { useAlerts } from './useAlerts'
import { usePolling } from './usePolling'

const TABS = [
  { id: 'home', label: 'Dashboard', icon: <path d="M3 11 12 3l9 8v9a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z" /> },
  { id: 'usage', label: 'Usage', icon: <path d="M5 20V12M10 20V6M15 20v-9M20 20V3" /> },
  { id: 'history', label: 'History', icon: <path d="M4 19V5M4 19h16M8 15l4-5 3 3 5-6" /> },
  { id: 'alerts', label: 'Alerts', icon: <><path d="M6 9a6 6 0 1 1 12 0c0 5 2 6.5 2 6.5H4S6 14 6 9" /><path d="M10 19a2 2 0 0 0 4 0" /></> },
  { id: 'settings', label: 'Settings', icon: <><circle cx="12" cy="12" r="3" /><path d="M12 2v3M12 19v3M4.2 4.2l2.1 2.1M17.7 17.7l2.1 2.1M2 12h3M19 12h3M4.2 19.8l2.1-2.1M17.7 6.3l2.1-2.1" /></> },
]

// Keep the open page in the URL (#usage, #alerts ...) so refresh and the back button work
function readHash() {
  const id = window.location.hash.slice(1)
  return TABS.some((t) => t.id === id) ? id : 'home'
}

export default function App() {
  const [tab, setTab] = useState(readHash)
  const [refreshKey, setRefreshKey] = useState(0)
  const [theme, setTheme] = useTheme()
  const [notify, setNotify] = useStoredState('notify', false)

  // The live reading is fetched once here (every 3 s) and shared by all pages.
  const { data: latest, error } = usePolling((s) => api.latest(s), 3000, [refreshKey])
  const alerts = useAlerts({ notify })

  const go = useCallback((id) => {
    setTab(id)
    window.history.pushState(null, '', id === 'home' ? '#' : `#${id}`)
    window.scrollTo({ top: 0 })
  }, [])

  useEffect(() => {
    const onPop = () => setTab(readHash())
    window.addEventListener('popstate', onPop)
    return () => window.removeEventListener('popstate', onPop)
  }, [])

  // Show the level in the browser tab title, e.g. "62% · AquaSense"
  useEffect(() => {
    document.title = latest?.has_data ? `${latest.level_percent.toFixed(0)}% · AquaSense` : 'AquaSense · Smart Water Tank'
  }, [latest?.has_data, latest?.level_percent])

  const online = latest?.online
  const statusText = error ? 'Server unreachable' : !latest ? 'Connecting…' : online ? 'Device online' : 'Device offline'
  const current = TABS.find((t) => t.id === tab)

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand">
          <svg viewBox="0 0 24 24" className="brand__logo"><path d="M12 2C9 6.5 6 10 6 14a6 6 0 0 0 12 0c0-4-3-7.5-6-12z" /></svg>
          <div>
            <div className="brand__name">
              <span className="only-mobile">AquaSense</span>
              <span className="only-desktop">{current.label}</span>
            </div>
            <div className="brand__sub">{latest?.demo ? 'Live demo · simulated sensor' : 'Home water tank'}</div>
          </div>
        </div>
        <div className="topbar__right">
          <button className="icon-btn only-mobile" aria-label="Alerts" onClick={() => go('alerts')}>
            <svg viewBox="0 0 24 24"><path d="M6 9a6 6 0 1 1 12 0c0 5 2 6.5 2 6.5H4S6 14 6 9" /><path d="M10 19a2 2 0 0 0 4 0" /></svg>
            {alerts.unread > 0 && <span className="badge">{alerts.unread > 9 ? '9+' : alerts.unread}</span>}
          </button>
          <div className={`conn ${error ? 'conn--err' : online ? 'conn--on' : 'conn--off'}`}>
            <span className="conn__dot" /><span className="conn__text">{statusText}</span>
          </div>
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
        {latest && tab === 'home' && <Dashboard latest={latest} go={go} />}
        {latest && tab === 'usage' && <Usage />}
        {latest && tab === 'history' && <History settings={latest.settings} />}
        {tab === 'alerts' && <Alerts events={alerts.events} lastSeen={alerts.lastSeen} markAllRead={alerts.markAllRead} />}
        {tab === 'settings' && (
          <Settings demo={latest?.demo} theme={theme} setTheme={setTheme} notify={notify} setNotify={setNotify}
            onSaved={() => setRefreshKey((k) => k + 1)} />
        )}
      </main>

      <nav className="tabbar" aria-label="Main">
        {TABS.map((t) => (
          <button key={t.id} className={tab === t.id ? 'active' : ''} onClick={() => go(t.id)}>
            <span className="tabbar__icon">
              <svg viewBox="0 0 24 24">{t.icon}</svg>
              {t.id === 'alerts' && alerts.unread > 0 && <span className="badge">{alerts.unread > 9 ? '9+' : alerts.unread}</span>}
            </span>
            <span>{t.label}</span>
          </button>
        ))}
      </nav>

      <Toasts toasts={alerts.toasts} onDismiss={alerts.dismiss} onOpen={() => go('alerts')} />
    </div>
  )
}
