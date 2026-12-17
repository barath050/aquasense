import { useEffect, useState } from 'react'
import { api } from '../api'

const FIELDS = [
  { key: 'tank_height_cm', label: 'Tank inside height', unit: 'cm',
    help: 'Measure from the tank floor to the full-water line.' },
  { key: 'sensor_gap_cm', label: 'Sensor gap when full', unit: 'cm',
    help: 'Distance from the sensor to the water when full. Keep it above 25 cm (sensor blind zone).' },
  { key: 'capacity_litres', label: 'Tank capacity', unit: 'L', help: '' },
  { key: 'low_alert_percent', label: 'Low level alert', unit: '%', help: '' },
  { key: 'high_alert_percent', label: 'High level alert', unit: '%', help: '' },
]

const THEMES = [
  { id: 'system', label: 'System' },
  { id: 'light', label: 'Light' },
  { id: 'dark', label: 'Dark' },
]

const EXPORTS = [
  { hours: 24, label: 'Last 24 hours' },
  { hours: 24 * 7, label: 'Last 7 days' },
  { hours: 24 * 30, label: 'Last 30 days' },
]

export default function Settings({ demo, theme, setTheme, notify, setNotify, onSaved }) {
  return (
    <div className="page page--narrow">
      <h2 className="page__title">Settings</h2>
      <Appearance theme={theme} setTheme={setTheme} />
      <Notifications notify={notify} setNotify={setNotify} />
      <TankSetup demo={demo} onSaved={onSaved} />
      <DataSection demo={demo} />
      <About demo={demo} />
    </div>
  )
}

function Appearance({ theme, setTheme }) {
  return (
    <section className="card section">
      <div>
        <h3>Appearance</h3>
        <p className="muted small">Choose light or dark, or follow your device setting.</p>
      </div>
      <div className="segmented segmented--3">
        {THEMES.map((t) => (
          <button key={t.id} className={theme === t.id ? 'active' : ''} onClick={() => setTheme(t.id)}>{t.label}</button>
        ))}
      </div>
    </section>
  )
}

function Notifications({ notify, setNotify }) {
  const supported = 'Notification' in window
  const [permission, setPermission] = useState(supported ? Notification.permission : 'unsupported')

  const toggle = async () => {
    if (notify) return setNotify(false)
    if (!supported) return
    const result = permission === 'granted' ? 'granted' : await Notification.requestPermission()
    setPermission(result)
    setNotify(result === 'granted')
  }

  const test = () => {
    try {
      new Notification('AquaSense', { body: 'Notifications are working 🎉', icon: '/favicon.svg' })
    } catch {
      alert('This browser only shows notifications from installed apps.')
    }
  }

  return (
    <section className="card section">
      <div className="section__row">
        <div>
          <h3>Browser notifications</h3>
          <p className="muted small">
            {permission === 'denied'
              ? 'Blocked by the browser. Allow notifications in the site settings (🔒 icon in the address bar).'
              : permission === 'unsupported'
                ? 'This browser does not support notifications.'
                : 'Get a pop-up when the tank is low, nearly full, or the device reconnects.'}
          </p>
        </div>
        <button className={`switch ${notify ? 'on' : ''}`} role="switch" aria-checked={notify}
          disabled={permission === 'denied' || permission === 'unsupported'} onClick={toggle}>
          <span />
        </button>
      </div>
      {notify && <button className="btn btn--ghost btn--neutral" onClick={test}>Send test notification</button>}
    </section>
  )
}

function TankSetup({ demo, onSaved }) {
  const [form, setForm] = useState(null)
  const [msg, setMsg] = useState(null)
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    api.getSettings().then(setForm).catch((e) => setMsg({ tone: 'danger', text: e.message }))
  }, [])

  const save = async (e) => {
    e.preventDefault()
    setSaving(true)
    try {
      const data = Object.fromEntries(Object.entries(form).map(([k, v]) => [k, Number(v)]))
      setForm(await api.saveSettings(data))
      setMsg({ tone: 'ok', text: 'Settings saved. New readings will use these values.' })
      onSaved?.()
    } catch (err) {
      setMsg({ tone: 'danger', text: err.message })
    } finally {
      setSaving(false)
    }
  }

  return (
    <form className="card form" onSubmit={save}>
      <div>
        <h3>Tank setup</h3>
        {demo && <p className="muted small">🔒 Locked on the public demo.</p>}
      </div>
      {!form ? <div className="muted">Loading…</div> : (
        <>
          <div className="form__grid">
            {FIELDS.map((f) => (
              <label key={f.key} className="field">
                <span className="field__label">{f.label}</span>
                <div className="field__input">
                  <input type="number" inputMode="decimal" step="any" required disabled={demo}
                    value={form[f.key]} onChange={(e) => setForm({ ...form, [f.key]: e.target.value })} />
                  <span className="field__unit">{f.unit}</span>
                </div>
                {f.help && <span className="field__help">{f.help}</span>}
              </label>
            ))}
          </div>
          {msg && <div className={`alert alert--${msg.tone}`}>{msg.text}</div>}
          {!demo && <button className="btn" disabled={saving}>{saving ? 'Saving…' : 'Save settings'}</button>}
        </>
      )}
    </form>
  )
}

function DataSection({ demo }) {
  const [hours, setHours] = useState(24)
  const [msg, setMsg] = useState(null)

  const clear = async () => {
    if (!window.confirm('Delete all stored readings and alerts? This cannot be undone.')) return
    try {
      await api.clearReadings()
      setMsg('All readings deleted.')
    } catch (e) {
      setMsg(e.message)
    }
  }

  return (
    <section className="card section">
      <div>
        <h3>Data</h3>
        <p className="muted small">Download readings as a CSV file — opens in Excel or Google Sheets.</p>
      </div>
      <div className="export">
        <select value={hours} onChange={(e) => setHours(Number(e.target.value))} aria-label="Export period">
          {EXPORTS.map((x) => <option key={x.hours} value={x.hours}>{x.label}</option>)}
        </select>
        <a className="btn btn--small" href={api.exportUrl(hours)} download>⬇ Export CSV</a>
      </div>
      {!demo && <button type="button" className="btn btn--ghost" onClick={clear}>Clear all readings</button>}
      {msg && <div className="alert alert--ok">{msg}</div>}
    </section>
  )
}

function About({ demo }) {
  return (
    <section className="card section about">
      <h3>About</h3>
      <div className="details">
        <div className="row"><span className="muted">App</span><span>AquaSense v2.0</span></div>
        <div className="row"><span className="muted">Mode</span><span>{demo ? 'Public demo (simulated)' : 'Live ESP32'}</span></div>
        <div className="row"><span className="muted">Hardware</span><span>ESP32 + JSN-SR04T</span></div>
        <div className="row"><span className="muted">Stack</span><span>React · FastAPI · SQLite</span></div>
        <div className="row"><span className="muted">API docs</span><a className="link" href="/docs" target="_blank" rel="noreferrer">Open /docs ↗</a></div>
      </div>
    </section>
  )
}
