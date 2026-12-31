import { useEffect, useState } from 'react'
import { loadSetting, saveSetting } from '../lib/settings'

// Keep the last tab across puzzle changes, and mount the chart only on first visit.
export function usePuzzleView(key: 'om-app:view' | 'ollb:view') {
  const [view, setView] = useState(() => loadSetting(key, 'table') === 'chart' ? 'chart' : 'table')
  const [chartMounted, setChartMounted] = useState(view === 'chart')
  useEffect(() => {
    if (view === 'chart') setChartMounted(true)
    saveSetting(key, view)
  }, [key, view])
  return { view, setView, chartMounted }
}
