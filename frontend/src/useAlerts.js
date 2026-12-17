import { useCallback, useEffect, useRef, useState } from 'react'
import { api } from './api'
import { load, save } from './preferences'
import { usePolling } from './usePolling'

/**
 * Watches the alert log:
 *  - unread count for the badge on the "Alerts" tab
 *  - in-app toast + browser notification when a NEW alert arrives
 */
export function useAlerts({ notify }) {
  const { data: events } = usePolling((s) => api.events(100, s), 10000)
  const [lastSeen, setLastSeen] = useState(() => load('lastSeenEvent', null))
  const [toasts, setToasts] = useState([])
  const notifiedUpTo = useRef(null)
  const notifyRef = useRef(notify)
  notifyRef.current = notify

  const dismiss = useCallback((id) => setToasts((t) => t.filter((x) => x.id !== id)), [])

  useEffect(() => {
    if (!events) return
    const maxId = events[0]?.id ?? 0

    // First visit ever: don't treat old history as unread
    if (lastSeen == null) {
      setLastSeen(maxId)
      save('lastSeenEvent', maxId)
    }
    // First load of this session: only alert on events that arrive from now on
    if (notifiedUpTo.current == null) {
      notifiedUpTo.current = maxId
      return
    }

    const fresh = events.filter((e) => e.id > notifiedUpTo.current).reverse()
    if (!fresh.length) return
    notifiedUpTo.current = maxId

    setToasts((t) => [...t, ...fresh.map((e) => ({ id: e.id, type: e.type, message: e.message }))].slice(-4))
    fresh.forEach((e) => {
      setTimeout(() => dismiss(e.id), 7000)
      if (notifyRef.current && 'Notification' in window && Notification.permission === 'granted') {
        try {
          new Notification('AquaSense', { body: e.message, icon: '/favicon.svg', tag: `event-${e.id}` })
        } catch {
          /* some mobile browsers only allow notifications from a service worker */
        }
      }
    })
  }, [events, lastSeen, dismiss])

  const unread = events && lastSeen != null ? events.filter((e) => e.id > lastSeen).length : 0

  const markAllRead = useCallback(() => {
    const maxId = events?.[0]?.id
    if (maxId != null) {
      setLastSeen(maxId)
      save('lastSeenEvent', maxId)
    }
  }, [events])

  return { events, unread, lastSeen, markAllRead, toasts, dismiss }
}
