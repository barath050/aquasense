import { useEffect, useRef, useState } from 'react'

/**
 * Calls `fetcher` every `intervalMs` milliseconds.
 * Optimisations:
 *  - pauses while the app is in the background (saves phone battery and data)
 *  - refreshes immediately when you come back to the app
 *  - cancels a slow request before starting the next one
 */
export function usePolling(fetcher, intervalMs, deps = []) {
  const [data, setData] = useState(null)
  const [error, setError] = useState(null)
  const [loading, setLoading] = useState(true)
  const fetcherRef = useRef(fetcher)
  fetcherRef.current = fetcher

  useEffect(() => {
    let timer = null
    let controller = null
    let stopped = false

    const run = async () => {
      controller?.abort()
      controller = new AbortController()
      try {
        const result = await fetcherRef.current(controller.signal)
        if (!stopped) {
          setData(result)
          setError(null)
        }
      } catch (e) {
        if (!stopped && e.name !== 'AbortError') setError(e)
      } finally {
        if (!stopped) setLoading(false)
      }
    }

    const start = () => {
      clearInterval(timer)
      run()
      timer = setInterval(run, intervalMs)
    }
    const onVisibility = () => {
      if (document.hidden) clearInterval(timer)
      else start()
    }

    setLoading(true)
    start()
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      stopped = true
      clearInterval(timer)
      controller?.abort()
      document.removeEventListener('visibilitychange', onVisibility)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [intervalMs, ...deps])

  return { data, error, loading }
}
