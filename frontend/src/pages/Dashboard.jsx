import Tank from '../components/Tank'
import LevelChart from '../components/LevelChart'
import { api } from '../api'
import { usePolling } from '../usePolling'
import { STATUS, estimate, formatLitres, timeAgo } from '../format'

export default function Dashboard({ latest, onOpenHistory }) {
  // Small 6-hour preview chart; refreshes every 30 s (history changes slowly)
  const { data: history } = usePolling((s) => api.history(6, s), 30000)
  const { data: stats } = usePolling((s) => api.stats(24, s), 30000)

  if (!latest.has_data) {
    return (
      <div className="card empty-state">
        <div className="empty-state__icon">📡</div>
        <h2>Waiting for the first reading</h2>
        <p>Start the ESP32 (or run <code>python simulator.py</code>) and the tank level will appear here.</p>
      </div>
    )
  }

  const s = latest.settings
  const status = STATUS[latest.status]
  const eta = estimate(latest)
  const rate = latest.rate_lpm

  return (
    <>
      {latest.status !== 'normal' && (
        <div className={`alert alert--${status.tone}`} role="alert">
          <span className="alert__dot" />
          {latest.status === 'low'
            ? `Water is below ${s.low_alert_percent}%. Consider turning on the motor.`
            : `Tank is above ${s.high_alert_percent}%. Turn off the motor to avoid overflow.`}
        </div>
      )}

      <section className="card hero">
        <div className="hero__tank">
          <Tank percent={latest.level_percent} tone={status.tone} />
        </div>
        <div className="hero__info">
          <span className={`pill pill--${status.tone}`}>{status.label}</span>
          <div className="hero__percent">
            {latest.level_percent.toFixed(0)}<span>%</span>
          </div>
          <div className="hero__litres">
            <b>{formatLitres(latest.litres)}</b> / {formatLitres(s.capacity_litres)} L
          </div>
          <div className="hero__trend">
            {rate == null || Math.abs(rate) < 0.2 ? (
              <span className="muted">Level steady</span>
            ) : (
              <span className={rate > 0 ? 'up' : 'down'}>
                {rate > 0 ? '▲ Filling' : '▼ Using'} {Math.abs(rate)} L/min
              </span>
            )}
          </div>
          {eta && (
            <div className="hero__eta muted">
              {eta.filling ? 'Full in' : 'Empty in'} ~{eta.text}
            </div>
          )}
        </div>
      </section>

      <section className="stats">
        <Stat label="24h low" value={stats?.min != null ? `${stats.min}%` : '—'} />
        <Stat label="24h high" value={stats?.max != null ? `${stats.max}%` : '—'} />
        <Stat label="24h avg" value={stats?.avg != null ? `${stats.avg}%` : '—'} />
        <Stat label="Updated" value={timeAgo(latest.seconds_ago)} />
      </section>

      <section className="card">
        <div className="card__head">
          <h3>Last 6 hours</h3>
          <button className="link" onClick={onOpenHistory}>See history →</button>
        </div>
        <LevelChart data={history} hours={6} low={s.low_alert_percent}
          high={s.high_alert_percent} height={180} />
      </section>

      <section className="card details">
        <Row label="Sensor distance" value={`${latest.distance_cm} cm`} />
        <Row label="Tank height" value={`${s.tank_height_cm} cm`} />
        <Row label="Alert levels" value={`${s.low_alert_percent}% – ${s.high_alert_percent}%`} />
      </section>
    </>
  )
}

function Stat({ label, value }) {
  return (
    <div className="stat">
      <div className="stat__value">{value}</div>
      <div className="stat__label">{label}</div>
    </div>
  )
}

function Row({ label, value }) {
  return (
    <div className="row">
      <span className="muted">{label}</span>
      <span>{value}</span>
    </div>
  )
}
