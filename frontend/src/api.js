// All calls use relative URLs ("/api/...").
// - In development, Vite forwards them to FastAPI (see vite.config.js).
// - In production, FastAPI serves this app itself, so it's the same address.

async function request(path, options = {}) {
  const res = await fetch(`/api${path}`, {
    headers: { 'Content-Type': 'application/json' },
    ...options,
  })
  if (!res.ok) {
    const body = await res.json().catch(() => ({}))
    const detail = Array.isArray(body.detail) ? body.detail[0]?.msg : body.detail
    throw new Error(detail || `Request failed (${res.status})`)
  }
  return res.json()
}

export const api = {
  latest: (signal) => request('/latest', { signal }),
  history: (hours, signal) => request(`/history?hours=${hours}&points=120`, { signal }),
  stats: (hours, signal) => request(`/stats?hours=${hours}`, { signal }),
  getSettings: () => request('/settings'),
  saveSettings: (data) => request('/settings', { method: 'PUT', body: JSON.stringify(data) }),
  clearReadings: () => request('/readings', { method: 'DELETE' }),
}
