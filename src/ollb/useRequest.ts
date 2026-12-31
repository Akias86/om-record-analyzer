import { useEffect, useState } from 'react'

// Stable callbacks identify requests. Never display the previous puzzle while
// the new one loads, even on the render before the effect runs.
export function useRequest<T>(load: ((signal: AbortSignal) => Promise<T>) | null) {
  const [attempt, setAttempt] = useState(0)
  const [result, setResult] = useState<{ load: typeof load; attempt: number; data?: T; error?: string }>()
  useEffect(() => {
    if (!load) {
      setResult(undefined)
      return
    }
    const controller = new AbortController()
    const { signal } = controller
    queueMicrotask(async () => {
      if (signal.aborted) return
      try {
        const data = await load(signal)
        if (!signal.aborted) setResult({ load, attempt, data })
      } catch (error) {
        if (!signal.aborted) setResult({ load, attempt, error: error instanceof Error ? error.message : String(error) })
      }
    })
    return () => controller.abort()
  }, [load, attempt])
  const current = result?.load === load && result?.attempt === attempt ? result : undefined
  return { data: current?.data, error: current?.error, retry: () => setAttempt(n => n + 1) }
}
