import { useEffect, useState } from 'react'
import { api } from '../api'

const FIELDS = [
  { key: 'tank_height_cm', label: 'Tank inside height', unit: 'cm',
    help: 'Measure from the tank floor to the full-water line.' },
  { key: 'sensor_gap_cm', label: 'Sensor gap when full', unit: 'cm',
    help: 'Distance from the sensor to the water when the tank is full. Keep it above 25 cm (sensor blind zone).' },
  { key: 'capacity_litres', label: 'Tank capacity', unit: 'L', help: '' },
  { key: 'low_alert_percent', label: 'Low level alert', unit: '%', help: '' },
  { key: 'high_alert_percent', label: 'High level alert', unit: '%', help: '' },
]

export default function Settings({ onSaved }) {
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

  const clear = async () => {
    if (!window.confirm('Delete all stored readings? This cannot be undone.')) return
    await api.clearReadings()
    setMsg({ tone: 'ok', text: 'All readings deleted.' })
  }

  if (!form) return <div className="card muted">Loading settings…</div>

  return (
    <form className="card form" onSubmit={save}>
      <h3>Tank setup</h3>
      {FIELDS.map((f) => (
        <label key={f.key} className="field">
          <span className="field__label">{f.label}</span>
          <div className="field__input">
            <input type="number" inputMode="decimal" step="any" required
              value={form[f.key]} onChange={(e) => setForm({ ...form, [f.key]: e.target.value })} />
            <span className="field__unit">{f.unit}</span>
          </div>
          {f.help && <span className="field__help">{f.help}</span>}
        </label>
      ))}

      {msg && <div className={`alert alert--${msg.tone}`}>{msg.text}</div>}

      <button className="btn" disabled={saving}>{saving ? 'Saving…' : 'Save settings'}</button>
      <button type="button" className="btn btn--ghost" onClick={clear}>Clear all readings</button>
    </form>
  )
}
