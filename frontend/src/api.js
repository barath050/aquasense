// All calls to the FastAPI server go through this file.
// The website and the API are served from the same address, so URLs are relative ("/api/...").

// Browser's offset from UTC in minutes (India = +330). Used to group usage by local day.
export const TZ_OFFSET = -new Date().getTimezoneOffset()

// ---------- login token (kept in the browser so you stay logged in) ----------
const TOKEN_KEY = 'aquasense.token'
let token = null
try { token = localStorage.getItem(TOKEN_KEY) } catch { /* storage blocked */ }

export function setToken(t) {
  token = t
  try { t ? localStorage.setItem(TOKEN_KEY, t) : localStorage.removeItem(TOKEN_KEY) } catch { /* ignore */ }
}
export const hasToken = () => !!token

async function request(path, options = {}) {
  const headers = { 'Content-Type': 'application/json', ...(options.headers || {}) }
  if (token) headers.Authorization = `Bearer ${token}`
  const res = await fetch(`/api${path}`, { ...options, headers })
  if (res.status === 401 && !/^\/auth\/(login|setup|signup)/.test(path)) {
    // session expired or logged out elsewhere -> back to the login screen
    setToken(null)
    window.dispatchEvent(new Event('aquasense:logged-out'))
  }
  if (!res.ok) {
    const body = await res.json().catch(() => ({}))
    const detail = Array.isArray(body.detail) ? friendly(body.detail[0]) : body.detail
    const err = new Error(detail || `Request failed (${res.status})`)
    err.status = res.status
    throw err
  }
  return res.json()
}

// turn FastAPI validation errors into plain English
function friendly(e) {
  const field = e?.loc?.at(-1)
  if (field === 'username' && e.type?.includes('pattern')) return 'Username: 3–30 letters, numbers, dot, dash or underscore'
  if (field === 'password' || field === 'new_password') return 'Password must be at least 6 characters'
  if (field === 'code') return 'The code is 6 digits'
  return e?.msg
}

const json = (method, data) => ({ method, body: JSON.stringify(data) })

export const api = {
  // login
  authStatus: () => request('/auth/status'),
  login: (username, password) => request('/auth/login', json('POST', { username, password })),
  setup: (username, password) => request('/auth/setup', json('POST', { username, password })),
  logout: () => request('/auth/logout', { method: 'POST' }),
  me: () => request('/auth/me'),
  changePassword: (current_password, new_password) =>
    request('/auth/password', json('PUT', { current_password, new_password })),
  users: () => request('/users'),
  addUser: (username, password, role) => request('/users', json('POST', { username, password, role })),
  deleteUser: (id) => request(`/users/${id}`, { method: 'DELETE' }),
  approveUser: (id) => request(`/users/${id}/approve`, { method: 'POST' }),
  signupRequest: (email) => request('/auth/signup/request', json('POST', { email })),
  signupVerify: (data) => request('/auth/signup/verify', json('POST', data)),

  // tank data
  latest: (signal) => request('/latest', { signal }),
  history: (hours, signal) => request(`/history?hours=${hours}&points=120`, { signal }),
  stats: (hours, signal) => request(`/stats?hours=${hours}`, { signal }),
  usage: (days, signal) => request(`/usage?days=${days}&tz_offset_min=${TZ_OFFSET}`, { signal }),
  events: (limit = 50, signal) => request(`/events?limit=${limit}`, { signal }),
  device: (signal) => request('/device', { signal }),
  getSettings: () => request('/settings'),
  saveSettings: (data) => request('/settings', json('PUT', data)),
  clearReadings: () => request('/readings', { method: 'DELETE' }),

  // CSV needs the login token, so it is fetched and then saved as a file
  async downloadCsv(hours) {
    const res = await fetch(`/api/export.csv?hours=${hours}&tz_offset_min=${TZ_OFFSET}`, {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    })
    if (!res.ok) throw new Error('Export failed')
    const name = /filename="([^"]+)"/.exec(res.headers.get('Content-Disposition') || '')?.[1] || 'aquasense.csv'
    const url = URL.createObjectURL(await res.blob())
    const a = Object.assign(document.createElement('a'), { href: url, download: name })
    document.body.appendChild(a); a.click(); a.remove()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  },
}
