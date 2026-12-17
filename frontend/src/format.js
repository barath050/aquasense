export const STATUS = {
  low: { label: 'Low level', tone: 'danger' },
  high: { label: 'Almost full', tone: 'warn' },
  normal: { label: 'Normal', tone: 'ok' },
}

export const EVENT_TYPES = {
  low: { label: 'Low level', tone: 'danger', icon: '▼' },
  high: { label: 'High level', tone: 'warn', icon: '▲' },
  normal: { label: 'Recovered', tone: 'ok', icon: '✓' },
  device: { label: 'Device', tone: 'info', icon: '⚡' },
}

export function timeAgo(seconds) {
  if (seconds == null) return '—'
  if (seconds < 5) return 'just now'
  if (seconds < 60) return `${seconds}s ago`
  if (seconds < 3600) return `${Math.floor(seconds / 60)} min ago`
  if (seconds < 86400) return `${Math.floor(seconds / 3600)} h ago`
  return `${Math.floor(seconds / 86400)} d ago`
}

export function timeAgoIso(iso) {
  return timeAgo(Math.max(0, Math.round((Date.now() - new Date(iso)) / 1000)))
}

export function duration(fromIso) {
  const mins = Math.max(0, (Date.now() - new Date(fromIso)) / 60000)
  if (mins < 60) return `${Math.round(mins)} min`
  if (mins < 1440) return `${Math.floor(mins / 60)}h ${Math.round(mins % 60)}m`
  return `${Math.floor(mins / 1440)}d ${Math.floor((mins % 1440) / 60)}h`
}

export function clock(iso) {
  return new Date(iso).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })
}

export function dayLabel(iso) {
  const d = new Date(iso)
  const today = new Date()
  const yest = new Date(Date.now() - 86400000)
  if (d.toDateString() === today.toDateString()) return 'Today'
  if (d.toDateString() === yest.toDateString()) return 'Yesterday'
  return d.toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'short' })
}

export function formatLitres(l) {
  if (l == null) return '—'
  return Math.round(l).toLocaleString('en-IN')
}

/** Estimate time until the tank is full (filling) or empty (draining). */
export function estimate(latest) {
  const rate = latest?.rate_lpm
  if (!rate || Math.abs(rate) < 0.2) return null
  const cap = latest.settings.capacity_litres
  const minutes = rate > 0 ? (cap - latest.litres) / rate : latest.litres / -rate
  if (!isFinite(minutes) || minutes <= 0) return null
  const h = Math.floor(minutes / 60)
  const m = Math.round(minutes % 60)
  return { filling: rate > 0, text: h > 0 ? `${h}h ${m}m` : `${m} min` }
}

/** WiFi signal (dBm) -> 0..4 bars and a label */
export function signal(rssi) {
  if (rssi == null) return { bars: 0, label: 'Unknown' }
  if (rssi >= -55) return { bars: 4, label: 'Excellent' }
  if (rssi >= -65) return { bars: 3, label: 'Good' }
  if (rssi >= -75) return { bars: 2, label: 'Fair' }
  return { bars: 1, label: 'Weak' }
}
