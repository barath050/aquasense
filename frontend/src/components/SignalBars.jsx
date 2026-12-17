import { signal } from '../format'

export default function SignalBars({ rssi }) {
  const { bars, label } = signal(rssi)
  return (
    <span className="signal" title={rssi != null ? `${rssi} dBm` : 'No signal data'}>
      <span className="signal__bars" aria-hidden="true">
        {[1, 2, 3, 4].map((b) => <i key={b} className={b <= bars ? 'on' : ''} style={{ height: `${b * 25}%` }} />)}
      </span>
      {label}
    </span>
  )
}
