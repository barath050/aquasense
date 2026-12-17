import { useEffect, useMemo, useState } from 'react'
import { EVENT_TYPES, clock, dayLabel, timeAgoIso } from '../format'

const FILTERS = [
  { id: 'all', label: 'All' },
  { id: 'low', label: 'Low' },
  { id: 'high', label: 'High' },
  { id: 'normal', label: 'Recovered' },
  { id: 'device', label: 'Device' },
]

export default function Alerts({ events, lastSeen, markAllRead }) {
  const [filter, setFilter] = useState('all')
  // Remember which alerts were unread when the page opened, then mark them read
  const [unreadAtOpen] = useState(lastSeen)
  useEffect(() => {
    if (events) markAllRead()
  }, [events, markAllRead])

  const groups = useMemo(() => {
    const list = (events ?? []).filter((e) => filter === 'all' || e.type === filter)
    const map = new Map()
    list.forEach((e) => {
      const key = dayLabel(e.created_at)
      if (!map.has(key)) map.set(key, [])
      map.get(key).push(e)
    })
    return [...map.entries()]
  }, [events, filter])

  const counts = useMemo(() => {
    const c = { all: events?.length ?? 0 }
    events?.forEach((e) => { c[e.type] = (c[e.type] ?? 0) + 1 })
    return c
  }, [events])

  return (
    <div className="page">
      <div className="page__head">
        <h2 className="page__title">Alerts</h2>
        <div className="chips" role="tablist">
          {FILTERS.map((f) => (
            <button key={f.id} role="tab" aria-selected={filter === f.id}
              className={`chip ${filter === f.id ? 'active' : ''}`} onClick={() => setFilter(f.id)}>
              {f.label} <span className="chip__count">{counts[f.id] ?? 0}</span>
            </button>
          ))}
        </div>
      </div>

      {!events && <div className="skeleton" />}
      {events && groups.length === 0 && (
        <div className="card empty-state">
          <div className="empty-state__icon">🔔</div>
          <h2>No alerts here</h2>
          <p>You'll see low-level, high-level and device alerts in this list.</p>
        </div>
      )}

      {groups.map(([day, items]) => (
        <section key={day} className="card timeline">
          <h3 className="timeline__day">{day}</h3>
          <ul>
            {items.map((e) => {
              const meta = EVENT_TYPES[e.type] ?? EVENT_TYPES.device
              const isNew = unreadAtOpen != null && e.id > unreadAtOpen
              return (
                <li key={e.id} className="timeline__item">
                  <span className={`event-icon event-icon--${meta.tone}`}>{meta.icon}</span>
                  <div className="timeline__body">
                    <div className="timeline__msg">
                      {e.message}
                      {isNew && <span className="new-dot">New</span>}
                    </div>
                    <div className="muted small">
                      {meta.label}{e.level_percent != null && ` · ${e.level_percent.toFixed(0)}%`} · {timeAgoIso(e.created_at)}
                    </div>
                  </div>
                  <span className="timeline__time muted small">{clock(e.created_at)}</span>
                </li>
              )
            })}
          </ul>
        </section>
      ))}
    </div>
  )
}
