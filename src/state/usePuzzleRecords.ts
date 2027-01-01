import { useEffect, useMemo, useState } from 'react'
import { fetchRecords, fetchMetrics } from '../api/om'
import type { OmRecordDTO, OmMetricDTO } from '../types'
import { asOmType, type OmType } from '../lib/manifold'
import { computeUserFrontierByManifold, frontierDetailsForPuzzle } from '../lib/userFrontier'
import { useUserSolutions } from './userSolutions'
import type { UserSolutionRecord } from './userSolutions'

// Puzzle-level data shared by the records table and the Pareto chart, so the
// fetch happens once no matter which view is mounted. Also hosts the
// frontier-refresh effect: it must run while the table (the default view) is
// showing, not only when the chart is mounted.
export interface PuzzleRecordsData {
  records: OmRecordDTO[]
  // Whether `records` belongs to the currently selected puzzle (guards the
  // window between navigating to puzzle B and B's fetch resolving).
  recordsReady: boolean
  loading: boolean
  error: string | null
  puzzleType: OmType | null
  metrics: OmMetricDTO[]
  puzzleUserRecords: UserSolutionRecord[]
  userFrontierByManifold: Map<string, Set<string>>
}

export function usePuzzleRecords(puzzleId: string | null, detailType?: string): PuzzleRecordsData {
  const [records, setRecords] = useState<OmRecordDTO[]>([])
  // Which puzzle the `records` state belongs to. Stays `null` until the
  // first successful fetch lands, and is updated together with `records`.
  // Used to guard the frontier-refresh effect so navigating from puzzle A
  // to B doesn't momentarily recompute B's slice against A's stale records
  // (which are still in state until B's fetch resolves) — that race caused
  // the sidebar list to flicker (records wrongly appearing/disappearing)
  // before the correct data arrived.
  const [recordsPuzzleId, setRecordsPuzzleId] = useState<string | null>(null)
  const [metrics, setMetrics] = useState<OmMetricDTO[]>([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!puzzleId) {
      setRecords([])
      setRecordsPuzzleId(null)
      setMetrics([])
      setLoading(false)
      setError(null)
      return
    }
    let cancelled = false
    setLoading(true)
    setError(null)
    Promise.all([fetchRecords(puzzleId, { useCache: false }), fetchMetrics()])
      .then(([recs, mets]) => {
        if (cancelled) return
        setRecords(recs)
        setRecordsPuzzleId(puzzleId)
        setMetrics(mets)
        setLoading(false)
      })
      .catch((err) => {
        if (cancelled) return
        setError(err instanceof Error ? err.message : String(err))
        setLoading(false)
      })
    return () => { cancelled = true }
  }, [puzzleId])

  const recordsReady = recordsPuzzleId !== null && recordsPuzzleId === puzzleId
  const local = useLocalRecords(puzzleId, records, recordsReady, detailType)
  return useMemo(() => ({
    records, recordsReady, loading, error, metrics, ...local,
  }), [records, recordsReady, loading, error, metrics, local])
}

export function useLocalRecords(
  puzzleId: string | null, records: OmRecordDTO[], recordsReady: boolean, detailType?: string, ollb = false,
) {
  const { records: userRecords, recordsLoaded, refreshFrontierForPuzzle } = useUserSolutions()
  const puzzleUserRecords = useMemo(
    () => userRecords.filter((r) => r.puzzleId === puzzleId),
    [userRecords, puzzleId],
  )
  const puzzleType = asOmType(detailType)
    ?? asOmType(recordsReady ? records[0]?.puzzle.type : undefined)
    ?? asOmType(puzzleUserRecords.find((r) => asOmType(r.puzzleType))?.puzzleType)

  const userFrontierByManifold = useMemo<Map<string, Set<string>>>(() => {
    if (!recordsReady || !puzzleType || puzzleUserRecords.length === 0) return new Map()
    return computeUserFrontierByManifold(puzzleType, records.flatMap((r) => r.score ? [r.score] : []), puzzleUserRecords, ollb)
  }, [recordsReady, puzzleType, puzzleUserRecords, records, ollb])

  useEffect(() => {
    if (recordsLoaded && puzzleId && recordsReady && puzzleType) {
      refreshFrontierForPuzzle(puzzleId, frontierDetailsForPuzzle(puzzleId, puzzleUserRecords, userFrontierByManifold))
    }
  }, [puzzleId, recordsReady, recordsLoaded, puzzleType, puzzleUserRecords, userFrontierByManifold, refreshFrontierForPuzzle])

  // Stable identity: consumers (RecordsTable, ParetoChart) are memoized and
  // must not re-render on unrelated App state changes (e.g. player open).
  return useMemo(() => ({
    puzzleType,
    puzzleUserRecords,
    userFrontierByManifold,
  }), [puzzleType, puzzleUserRecords, userFrontierByManifold])
}
