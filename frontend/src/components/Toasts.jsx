import { EVENT_TYPES } from '../format'

export default function Toasts({ toasts, onDismiss, onOpen }) {
  if (!toasts.length) return null
  return (
    <div className="toasts" aria-live="polite">
      {toasts.map((t) => {
        const meta = EVENT_TYPES[t.type] ?? EVENT_TYPES.device
        return (
          <div key={t.id} className={`toast toast--${meta.tone}`} role="status">
            <span className={`event-icon event-icon--${meta.tone}`}>{meta.icon}</span>
            <button className="toast__body" onClick={onOpen}>
              <b>{meta.label}</b>
              <span>{t.message}</span>
            </button>
            <button className="toast__close" aria-label="Dismiss" onClick={() => onDismiss(t.id)}>×</button>
          </div>
        )
      })}
    </div>
  )
}
