export const STATUS = {
  low: { label: 'Low level', tone: 'danger' },
  high: { label: 'Almost full', tone: 'warn' },
  normal: { label: 'Normal', tone: 'ok' },
}

export function timeAgo(seconds) {
  if (seconds == null) return '—'
  if (seconds < 5) return 'just now'
  if (seconds < 60) return `${seconds}s ago`
  if (seconds < 3600) return `${Math.floor(seconds / 60)} min ago`
  if (seconds < 86400) return `${Math.floor(seconds / 3600)} h ago`
  return `${Math.floor(seconds / 86400)} d ago`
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
  return {
    filling: rate > 0,
    text: h > 0 ? `${h}h ${m}m` : `${m} min`,
  }
}
