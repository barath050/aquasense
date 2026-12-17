import { useState } from 'react'
import { Bar, BarChart, CartesianGrid, Cell, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { api } from '../api'
import { formatLitres } from '../format'
import { useIsDesktop } from '../useIsDesktop'
import { usePolling } from '../usePolling'

const RANGES = [7, 14, 30]

const TIPS = [
  'Fix dripping taps — one drip per second wastes about 20 litres a day.',
  'Turn off the motor when the tank reaches 90% to avoid overflow.',
  'A 5-minute shower uses roughly 40 litres less than a bucket bath with running water.',
  'Run the washing machine only with full loads.',
  'Reuse RO purifier waste water for mopping or plants.',
]

function dayName(date, short) {
  const d = new Date(`${date}T00:00:00`)
  return short
    ? d.toLocaleDateString('en-IN', { weekday: 'short' })
    : d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })
}

function UsageTip({ active, payload }) {
  if (!active || !payload?.length) return null
  const d = payload[0].payload
  return (
    <div className="chart-tip">
      <div className="chart-tip__time">
        {new Date(`${d.date}T00:00:00`).toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'short' })}
      </div>
      <div><b>{formatLitres(d.used)} L</b> used</div>
      <div className="muted">{formatLitres(d.refilled)} L refilled · {d.refills} refill{d.refills === 1 ? '' : 's'}</div>
    </div>
  )
}

export default function Usage() {
  const [days, setDays] = useState(7)
  const isDesktop = useIsDesktop()
  const { data } = usePolling((s) => api.usage(days, s), 60000, [days])

  const full = data?.slice(0, -1).filter((d) => d.used > 0) ?? []   // complete days only
  const today = data?.[data.length - 1]
  const total = data?.reduce((a, d) => a + d.used, 0) ?? 0
  const avg = full.length ? full.reduce((a, d) => a + d.used, 0) / full.length : 0
  const refills = data?.reduce((a, d) => a + d.refills, 0) ?? 0
  const peak = full.length ? full.reduce((a, d) => (d.used > a.used ? d : a)) : null
  const low = full.length ? full.reduce((a, d) => (d.used < a.used ? d : a)) : null
  const tip = TIPS[new Date().getDate() % TIPS.length]

  return (
    <div className="page">
      <div className="page__head">
        <h2 className="page__title">Water usage</h2>
        <div className="segmented segmented--3" role="tablist">
          {RANGES.map((r) => (
            <button key={r} role="tab" aria-selected={days === r} className={days === r ? 'active' : ''}
              onClick={() => setDays(r)}>{r} days</button>
          ))}
        </div>
      </div>

      <section className="stats">
        <div className="stat"><div className="stat__value">{formatLitres(today?.used)} L</div><div className="stat__label">Today</div></div>
        <div className="stat"><div className="stat__value">{formatLitres(avg)} L</div><div className="stat__label">Daily average</div></div>
        <div className="stat"><div className="stat__value">{formatLitres(total)} L</div><div className="stat__label">Total ({days}d)</div></div>
        <div className="stat"><div className="stat__value">{refills}</div><div className="stat__label">Tank refills</div></div>
      </section>

      <section className="card">
        <div className="card__head"><h3>Litres used per day</h3></div>
        {!data ? <div className="skeleton" /> : (
          <ResponsiveContainer width="100%" height={isDesktop ? 340 : 240}>
            <BarChart data={data} margin={{ top: 8, right: 8, left: -10, bottom: 0 }}>
              <CartesianGrid stroke="var(--grid)" vertical={false} />
              <XAxis dataKey="date" tickFormatter={(d) => dayName(d, days === 7)} interval={days === 30 ? 4 : days === 14 ? 1 : 0}
                tick={{ fill: 'var(--muted)', fontSize: 11 }} axisLine={false} tickLine={false} />
              <YAxis tick={{ fill: 'var(--muted)', fontSize: 11 }} axisLine={false} tickLine={false} unit=" L" width={56} />
              <Tooltip content={<UsageTip />} cursor={{ fill: 'var(--surface-2)' }} />
              {avg > 0 && <ReferenceLine y={avg} stroke="var(--muted)" strokeDasharray="4 4" />}
              <Bar dataKey="used" radius={[6, 6, 0, 0]} maxBarSize={44} isAnimationActive={false}>
                {data.map((d, i) => (
                  <Cell key={d.date} fill={i === data.length - 1 ? 'var(--accent)' : 'var(--bar)'} />
                ))}
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        )}
        <div className="legend">
          <span><i className="legend__dot" style={{ background: 'var(--accent)' }} /> Today (so far)</span>
          <span><i className="legend__line" style={{ color: 'var(--muted)' }} /> Daily average</span>
        </div>
      </section>

      <div className="grid-2">
        <section className="card">
          <h3>Highlights</h3>
          <div className="details" style={{ marginTop: 12 }}>
            <div className="row"><span className="muted">Highest day</span><span>{peak ? `${dayName(peak.date)} · ${formatLitres(peak.used)} L` : '—'}</span></div>
            <div className="row"><span className="muted">Lowest day</span><span>{low ? `${dayName(low.date)} · ${formatLitres(low.used)} L` : '—'}</span></div>
            <div className="row"><span className="muted">Avg refills / day</span><span>{data ? (refills / data.length).toFixed(1) : '—'}</span></div>
            <div className="row"><span className="muted">Est. monthly use</span><span>{avg ? `${formatLitres(avg * 30)} L` : '—'}</span></div>
          </div>
        </section>
        <section className="card tip">
          <h3>💡 Water-saving tip</h3>
          <p>{tip}</p>
        </section>
      </div>
    </div>
  )
}
