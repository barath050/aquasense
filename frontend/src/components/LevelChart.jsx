import { memo } from 'react'
import {
  Area, AreaChart, CartesianGrid, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis,
} from 'recharts'

function fmtTime(iso, hours) {
  const d = new Date(iso)
  return hours > 48
    ? d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short' })
    : d.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })
}

function ChartTooltip({ active, payload }) {
  if (!active || !payload?.length) return null
  const p = payload[0].payload
  return (
    <div className="chart-tip">
      <div className="chart-tip__time">
        {new Date(p.t).toLocaleString('en-IN', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })}
      </div>
      <div><b>{p.level}%</b> · {Math.round(p.litres)} L</div>
    </div>
  )
}

function LevelChart({ data, hours, low, high, height = 220 }) {
  if (!data?.length) return <div className="empty">No readings in this period yet</div>
  return (
    <ResponsiveContainer width="100%" height={height}>
      <AreaChart data={data} margin={{ top: 8, right: 8, left: -18, bottom: 0 }}>
        <defs>
          <linearGradient id="levelFill" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="var(--accent)" stopOpacity={0.45} />
            <stop offset="100%" stopColor="var(--accent)" stopOpacity={0.02} />
          </linearGradient>
        </defs>
        <CartesianGrid stroke="var(--grid)" vertical={false} />
        <XAxis dataKey="t" tickFormatter={(t) => fmtTime(t, hours)} minTickGap={40}
          tick={{ fill: 'var(--muted)', fontSize: 11 }} axisLine={false} tickLine={false} />
        <YAxis domain={[0, 100]} ticks={[0, 25, 50, 75, 100]} unit="%"
          tick={{ fill: 'var(--muted)', fontSize: 11 }} axisLine={false} tickLine={false} />
        {low != null && <ReferenceLine y={low} stroke="var(--danger)" strokeDasharray="4 4" />}
        {high != null && <ReferenceLine y={high} stroke="var(--warn)" strokeDasharray="4 4" />}
        <Tooltip content={<ChartTooltip />} cursor={{ stroke: 'var(--muted)', strokeDasharray: 3 }} />
        <Area type="monotone" dataKey="level" stroke="var(--accent)" strokeWidth={2}
          fill="url(#levelFill)" isAnimationActive={false} dot={false} />
      </AreaChart>
    </ResponsiveContainer>
  )
}

export default memo(LevelChart)
