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

export default function Settings({ user, onLogout, demo, theme, setTheme, notify, setNotify, onSaved }) {
  const isAdmin = user.role === 'admin'
  return (
    <div className="page page--narrow">
      <h2 className="page__title">Settings</h2>
      <Account user={user} onLogout={onLogout} demo={demo} />
      <Appearance theme={theme} setTheme={setTheme} />
      <Notifications notify={notify} setNotify={setNotify} />
      <TankSetup demo={demo} isAdmin={isAdmin} onSaved={onSaved} />
      {isAdmin && <Users me={user} demo={demo} />}
      <DataSection demo={demo} isAdmin={isAdmin} />
      <About demo={demo} />
    </div>
  )
}

function Account({ user, onLogout, demo }) {
  const [open, setOpen] = useState(false)
  const [cur, setCur] = useState('')
  const [next, setNext] = useState('')
  const [msg, setMsg] = useState(null)

  const change = async (e) => {
    e.preventDefault()
    if (next.length < 6) return setMsg({ tone: 'danger', text: 'New password must be at least 6 characters' })
    try {
      await api.changePassword(cur, next)
      setMsg({ tone: 'ok', text: 'Password changed. Other devices have been logged out.' })
      setCur(''); setNext(''); setOpen(false)
    } catch (err) {
      setMsg({ tone: 'danger', text: err.message })
    }
  }

  return (
    <section className="card section">
      <div className="section__row">
        <div className="account">
          <span className="avatar avatar--lg" aria-hidden="true">{user.username.slice(0, 1).toUpperCase()}</span>
          <div>
            <h3>{user.username}</h3>
            <p className="muted small">{user.role === 'admin' ? 'Admin · can change settings and users' : 'Viewer · can see the tank'}</p>
          </div>
        </div>
        <button className="btn btn--small btn--ghost btn--neutral" onClick={onLogout}>Log out</button>
      </div>
      {!(demo && user.username === 'demo') && (
        open ? (
          <form className="form" onSubmit={change}>
            <label className="field"><span className="field__label">Current password</span>
              <div className="field__input"><input type="password" autoComplete="current-password" value={cur} onChange={(e) => setCur(e.target.value)} /></div>
            </label>
            <label className="field"><span className="field__label">New password</span>
              <div className="field__input"><input type="password" autoComplete="new-password" value={next} onChange={(e) => setNext(e.target.value)} placeholder="At least 6 characters" /></div>
            </label>
            <div className="export">
              <button className="btn btn--small">Save password</button>
              <button type="button" className="btn btn--small btn--ghost btn--neutral" onClick={() => setOpen(false)}>Cancel</button>
            </div>
          </form>
        ) : <button className="link left" onClick={() => { setOpen(true); setMsg(null) }}>Change password</button>
      )}
      <div aria-live="polite" aria-atomic="true">{msg && <div className={`alert alert--${msg.tone}`}>{msg.text}</div>}</div>
    </section>
  )
}

function Users({ me, demo }) {
  const [list, setList] = useState(null)
  const [form, setForm] = useState({ username: '', password: '', role: 'viewer' })
  const [msg, setMsg] = useState(null)

  const load = () => api.users().then(setList).catch((e) => setMsg({ tone: 'danger', text: e.message }))
  useEffect(() => { load() }, [])
  const pendingCount = list?.filter((u) => u.status === 'pending').length || 0

  const add = async (e) => {
    e.preventDefault()
    if (!form.username.trim() || !form.password) return setMsg({ tone: 'danger', text: 'Enter a username and password' })
    try {
      await api.addUser(form.username.trim(), form.password, form.role)
      setMsg({ tone: 'ok', text: `Account "${form.username.trim()}" created.` })
      setForm({ username: '', password: '', role: 'viewer' })
      load()
    } catch (err) {
      setMsg({ tone: 'danger', text: err.message })
    }
  }

  const approve = async (u) => {
    try {
      await api.approveUser(u.id)
      setMsg({ tone: 'ok', text: `${u.username} can now log in.` })
      load()
    } catch (err) { setMsg({ tone: 'danger', text: err.message }) }
  }

  const remove = async (u) => {
    const pending = u.status === 'pending'
    if (!window.confirm(pending ? `Reject the sign-up from "${u.username}"?` : `Delete the account "${u.username}"?`)) return
    try { await api.deleteUser(u.id); load() } catch (err) { setMsg({ tone: 'danger', text: err.message }) }
  }

  return (
    <section className="card section">
      <div>
        <h3>Users {pendingCount > 0 && <span className="badge" aria-label={`${pendingCount} waiting`}>{pendingCount}</span>}</h3>
        <p className="muted small">People who sign up with their email wait here until you approve them. You can also add family members directly. Viewers can see the tank but can't change settings.</p>
      </div>
      <ul className="users">
        {list?.map((u) => (
          <li key={u.id} className={u.status === 'pending' ? 'is-pending' : ''}>
            <span className="avatar" aria-hidden="true">{u.username.slice(0, 1).toUpperCase()}</span>
            <span className="users__name">
              {u.username}{u.id === me.id && <span className="muted small"> (you)</span>}
              {u.email && <span className="users__email muted small">{u.email}</span>}
            </span>
            {u.status === 'pending' ? <>
              <span className="pill pill--warn">waiting</span>
              <button className="btn btn--small" onClick={() => approve(u)}>Approve</button>
              <button className="link danger" onClick={() => remove(u)}>Reject</button>
            </> : <>
              <span className={`pill ${u.role === 'admin' ? 'pill--warn' : 'pill--ok'}`}>{u.role}</span>
              {u.id !== me.id && <button className="link danger" onClick={() => remove(u)}>Remove</button>}
            </>}
          </li>
        ))}
      </ul>
      {!demo && (
        <form className="users__add" onSubmit={add}>
          <div className="field__input"><input placeholder="Username" autoCapitalize="none" aria-label="New username" value={form.username} onChange={(e) => setForm({ ...form, username: e.target.value })} /></div>
          <div className="field__input"><input type="password" placeholder="Password (6+)" aria-label="New password" autoComplete="new-password" value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} /></div>
          <select aria-label="Role" value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value })}>
            <option value="viewer">Viewer</option>
            <option value="admin">Admin</option>
          </select>
          <button className="btn btn--small">Add user</button>
        </form>
      )}
      <div aria-live="polite" aria-atomic="true">{msg && <div className={`alert alert--${msg.tone}`}>{msg.text}</div>}</div>
    </section>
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

function TankSetup({ demo, isAdmin, onSaved }) {
  const locked = demo || !isAdmin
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
        {demo ? <p className="muted small">🔒 Locked on the public demo.</p>
          : !isAdmin && <p className="muted small">🔒 Only an admin can change these.</p>}
      </div>
      {!form ? <div className="muted">Loading…</div> : (
        <>
          <div className="form__grid">
            {FIELDS.map((f) => (
              <label key={f.key} className="field">
                <span className="field__label">{f.label}</span>
                <div className="field__input">
                  <input type="number" inputMode="decimal" step="any" required disabled={locked}
                    value={form[f.key]} onChange={(e) => setForm({ ...form, [f.key]: e.target.value })} />
                  <span className="field__unit">{f.unit}</span>
                </div>
                {f.help && <span className="field__help">{f.help}</span>}
              </label>
            ))}
          </div>
          {msg && <div className={`alert alert--${msg.tone}`}>{msg.text}</div>}
          {!locked && <button className="btn" disabled={saving}>{saving ? 'Saving…' : 'Save settings'}</button>}
        </>
      )}
    </form>
  )
}

function DataSection({ demo, isAdmin }) {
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
        <button type="button" className="btn btn--small" onClick={() => api.downloadCsv(hours).catch((e) => setMsg(e.message))}>⬇ Export CSV</button>
      </div>
      {!demo && isAdmin && <button type="button" className="btn btn--ghost" onClick={clear}>Clear all readings</button>}
      {msg && <div className="alert alert--ok">{msg}</div>}
    </section>
  )
}

function About({ demo }) {
  return (
    <section className="card section about">
      <h3>About</h3>
      <div className="details">
        <div className="row"><span className="muted">App</span><span>AquaSense v2.1</span></div>
        <div className="row"><span className="muted">Mode</span><span>{demo ? 'Public demo (simulated)' : 'Live ESP32'}</span></div>
        <div className="row"><span className="muted">Hardware</span><span>ESP32 + JSN-SR04T</span></div>
        <div className="row"><span className="muted">Stack</span><span>React · FastAPI · PostgreSQL</span></div>
        <div className="row"><span className="muted">API docs</span><a className="link" href="/docs" target="_blank" rel="noreferrer">Open /docs ↗</a></div>
      </div>
    </section>
  )
}
