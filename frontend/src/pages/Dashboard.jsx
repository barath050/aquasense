import LevelChart from '../components/LevelChart'
import SignalBars from '../components/SignalBars'
import Tank from '../components/Tank'
import { api } from '../api'
import { STATUS, duration, estimate, formatLitres, timeAgo } from '../format'
import { useIsDesktop } from '../useIsDesktop'
import { usePolling } from '../usePolling'

export default function Dashboard({ latest, go }) {
  const isDesktop = useIsDesktop()
  // Slower-changing data refreshes less often than the live level (saves data/battery)
  const { data: history } = usePolling((s) => api.history(6, s), 30000)
  const { data: stats } = usePolling((s) => api.stats(24, s), 30000)
  const { data: usage } = usePolling((s) => api.usage(7, s), 60000)
  const { data: device } = usePolling((s) => api.device(s), 15000)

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
  const status = STATUS[latest.status] ?? STATUS.normal
  const eta = estimate(latest)
  const rate = latest.rate_lpm

  return (
    <div className="dash">
      {latest.status !== 'normal' && (
        <div className={`alert alert--${status.tone} dash__alert`} role="alert">
          <span className="alert__dot" />
          {latest.status === 'low'
            ? `Water is below ${s.low_alert_percent}%. Consider turning on the motor.`
            : `Tank is above ${s.high_alert_percent}%. Turn off the motor to avoid overflow.`}
        </div>
      )}

      <section className="card hero dash__hero">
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
          {eta && <div className="hero__eta muted">{eta.filling ? 'Full in' : 'Empty in'} ~{eta.text}</div>}
        </div>
      </section>

      <section className="stats dash__stats">
        <Stat label="24h low" value={stats?.min != null ? `${stats.min}%` : '—'} />
        <Stat label="24h high" value={stats?.max != null ? `${stats.max}%` : '—'} />
        <Stat label="24h avg" value={stats?.avg != null ? `${stats.avg}%` : '—'} />
        <Stat label="Updated" value={timeAgo(latest.seconds_ago)} />
      </section>

      <section className="card dash__chart">
        <div className="card__head">
          <h3>Last 6 hours</h3>
          <button className="link" onClick={() => go('history')}>See history →</button>
        </div>
        <LevelChart data={history} hours={6} low={s.low_alert_percent}
          high={s.high_alert_percent} height={isDesktop ? 300 : 180} />
      </section>

      <div className="dash__side">
        <Insights usage={usage} onOpen={() => go('usage')} />
        <DeviceCard device={device} latest={latest} />
      </div>
    </div>
  )
}

function Insights({ usage, onOpen }) {
  if (!usage) return <section className="card insights"><h3>Today's usage</h3><div className="skeleton skeleton--sm" /></section>
  const today = usage[usage.length - 1]
  const yesterday = usage[usage.length - 2]
  const pastDays = usage.slice(0, -1).filter((d) => d.used > 0)
  const avg = pastDays.length ? pastDays.reduce((a, d) => a + d.used, 0) / pastDays.length : 0
  const change = yesterday?.used ? Math.round(((today.used - yesterday.used) / yesterday.used) * 100) : null

  // How much of an average day has been used so far
  const progress = avg ? Math.min(100, (today.used / avg) * 100) : 0

  return (
    <section className="card insights">
      <div className="card__head">
        <h3>Today's usage</h3>
        <button className="link" onClick={onOpen}>Details →</button>
      </div>
      <div className="insights__main">
        <span className="insights__value">{formatLitres(today.used)}</span>
        <span className="muted"> L used</span>
      </div>
      <div className="progress" aria-label="Compared with an average day">
        <span style={{ width: `${progress}%` }} />
      </div>
      <div className="insights__grid">
        <div>
          <span className="muted small">vs yesterday</span>
          <b className={change == null ? '' : change > 0 ? 'text-warn' : 'text-ok'}>
            {change == null ? '—' : `${change > 0 ? '+' : ''}${change}%`}
          </b>
        </div>
        <div>
          <span className="muted small">Daily avg</span>
          <b>{formatLitres(avg)} L</b>
        </div>
        <div>
          <span className="muted small">Refills today</span>
          <b>{today.refills}</b>
        </div>
      </div>
    </section>
  )
}

function DeviceCard({ device, latest }) {
  return (
    <section className="card device">
      <div className="card__head">
        <h3>ESP32 sensor</h3>
        <span className={`pill ${latest.online ? 'pill--ok' : 'pill--warn'}`}>
          {latest.online ? 'Online' : 'Offline'}
        </span>
      </div>
      <div className="details">
        <Row label="Wi-Fi signal" value={<SignalBars rssi={device?.rssi ?? latest.rssi} />} />
        <Row label="Sensor distance" value={`${latest.distance_cm} cm`} />
        <Row label="Online for" value={device?.online_since ? duration(device.online_since) : '—'} />
        <Row label="Readings (24h)" value={device ? device.readings_24h.toLocaleString('en-IN') : '—'} />
        <Row label="Outages (24h)" value={device ? device.outages_24h : '—'} />
      </div>
    </section>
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
