import { useEffect, useState } from 'react'

// Small helpers to remember user choices in the browser (theme, notifications, read alerts).
// Wrapped in try/catch because some browsers block storage (e.g. private mode).
export function load(key, fallback) {
  try {
    const v = localStorage.getItem(`aquasense.${key}`)
    return v == null ? fallback : JSON.parse(v)
  } catch {
    return fallback
  }
}

export function save(key, value) {
  try {
    localStorage.setItem(`aquasense.${key}`, JSON.stringify(value))
  } catch {
    /* ignore */
  }
}

/** useState that is also saved in the browser */
export function useStoredState(key, fallback) {
  const [value, setValue] = useState(() => load(key, fallback))
  useEffect(() => save(key, value), [key, value])
  return [value, setValue]
}

/** Applies 'system' | 'light' | 'dark' to the page */
export function useTheme() {
  const [theme, setTheme] = useStoredState('theme', 'system')

  useEffect(() => {
    const mq = window.matchMedia('(prefers-color-scheme: light)')
    const apply = () => {
      const resolved = theme === 'system' ? (mq.matches ? 'light' : 'dark') : theme
      document.documentElement.dataset.theme = resolved
      document.querySelector('meta[name="theme-color"]')
        ?.setAttribute('content', resolved === 'light' ? '#f4f7fb' : '#0b1220')
    }
    apply()
    mq.addEventListener('change', apply)
    return () => mq.removeEventListener('change', apply)
  }, [theme])

  return [theme, setTheme]
}
