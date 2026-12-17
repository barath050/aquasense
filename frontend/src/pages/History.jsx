import { useState } from 'react'
import LevelChart from '../components/LevelChart'
import { api } from '../api'
import { usePolling } from '../usePolling'

const RANGES = [
  { label: '1H', hours: 1 },
  { label: '24H', hours: 24 },
  { label: '7D', hours: 24 * 7 },
  { label: '30D', hours: 24 * 30 },
]

export default function History({ settings }) {
  const [hours, setHours] = useState(24)
  const { data, loading } = usePolling((s) => api.history(hours, s), 20000, [hours])
  const { data: stats } = usePolling((s) => api.stats(hours, s), 20000, [hours])

  return (
    <>
      <div className="segmented" role="tablist">
        {RANGES.map((r) => (
          <button key={r.hours} role="tab" aria-selected={hours === r.hours}
            className={hours === r.hours ? 'active' : ''} onClick={() => setHours(r.hours)}>
            {r.label}
          </button>
        ))}
      </div>

      <section className="card">
        <div className="card__head"><h3>Water level</h3>
          {loading && <span className="muted small">Loading…</span>}
        </div>
        <LevelChart data={data} hours={hours} low={settings?.low_alert_percent}
          high={settings?.high_alert_percent} height={260} />
        <div className="legend">
          <span><i className="legend__line legend__line--danger" /> Low alert</span>
          <span><i className="legend__line legend__line--warn" /> High alert</span>
        </div>
      </section>

      <section className="stats stats--3">
        <div className="stat"><div className="stat__value">{stats?.min ?? '—'}%</div><div className="stat__label">Lowest</div></div>
        <div className="stat"><div className="stat__value">{stats?.max ?? '—'}%</div><div className="stat__label">Highest</div></div>
        <div className="stat"><div className="stat__value">{stats?.avg ?? '—'}%</div><div className="stat__label">Average</div></div>
      </section>
      <p className="muted small center">{stats?.count ?? 0} readings in this period</p>
    </>
  )
}
