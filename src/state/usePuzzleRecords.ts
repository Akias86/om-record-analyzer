import { useEffect, useMemo } from 'react'
import { fetchRecords } from '../api/om'
import type { OmRecordDTO } from '../types'
import { asOmType, type OmType } from '../lib/manifold'
import { computeUserFrontierByManifold, frontierDetailsForPuzzle } from '../lib/userFrontier'
import { useUserSolutions } from './userSolutions'
import type { UserSolutionRecord } from './userSolutions'
import { useRequest } from './useRequest'

const EMPTY_RECORDS: OmRecordDTO[] = []

// Shared by both views so frontier refreshes also run while the chart is hidden.
export interface PuzzleRecordsData {
  records: OmRecordDTO[]
  recordsReady: boolean
  loading: boolean
  error: string | null
  puzzleType: OmType | null
  puzzleUserRecords: UserSolutionRecord[]
  userFrontierByManifold: Map<string, Set<string>>
}

export function usePuzzleRecords(puzzleId: string | null, detailType?: string): PuzzleRecordsData {
  const load = useMemo(() => puzzleId ? () => fetchRecords(puzzleId, { useCache: false }) : null, [puzzleId])
  const { data, error } = useRequest(load)
  const records = data ?? EMPTY_RECORDS
  const recordsReady = data !== undefined
  const loading = !!puzzleId && !recordsReady && error === undefined
  const local = useLocalRecords(puzzleId, records, recordsReady, detailType)
  return useMemo(() => ({
    records, recordsReady, loading, error: error ?? null, ...local,
  }), [records, recordsReady, loading, error, local])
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
