import type { OmScoreDTO } from '../types'
import { fetchRecordsWithStatus, getPuzzleMeta } from '../api/om'
import { asOmType, manifoldsForType, supportsScore, partialCompare, type OmType } from './manifold'

interface ScoredUserItem {
  id: string
  puzzleId: string
  puzzleType: string
  score: OmScoreDTO
  solutionName?: string | null
}

export interface FrontierRecordDetail {
  id: string
  solutionName: string | null
  puzzleId: string
  manifoldIds: string[]
}

export interface UserFrontierSummary {
  greenCount: number
  records: FrontierRecordDetail[]
}

export interface FrontierProgressInfo {
  done: number
  total: number
  cacheHits: number
}

export function computeUserFrontierByManifold(
  puzzleType: OmType,
  leaderboardScores: OmScoreDTO[],
  userItems: ScoredUserItem[],
): Map<string, Set<string>> {
  const manifolds = manifoldsForType(puzzleType)
  const map = new Map<string, Set<string>>()
  if (manifolds.length === 0 || userItems.length === 0) return map

  // Union of all manifolds' score parts for this type. Used to determine
  // global domination between user records: when two records tie in a
  // single manifold's dimensions but one is better in dimensions outside
  // that manifold, the better one should win the tie.
  const allParts = [...new Set(manifolds.flatMap((m) => m.scoreParts))]
  for (const m of manifolds) {
    const leaderboard = leaderboardScores.filter((score) => supportsScore(m, score))
    const candidates = userItems.filter(({ score }) => supportsScore(m, score))
    const greenIds = new Set<string>()
    for (const candidate of candidates) {
      if (leaderboard.some((score) => {
        const order = partialCompare(m.scoreParts, candidate.score, score)
        return order === 'BIGGER' || order === 'EQUAL'
      })) continue
      if (candidates.some((other) => {
        if (other.id === candidate.id) return false
        const order = partialCompare(m.scoreParts, candidate.score, other.score)
        if (order !== 'EQUAL') return order === 'BIGGER'
        const acrossManifolds = partialCompare(allParts, candidate.score, other.score)
        return acrossManifolds === 'BIGGER' || (acrossManifolds === 'EQUAL' && other.id < candidate.id)
      })) continue
      greenIds.add(candidate.id)
    }
    map.set(m.id, greenIds)
  }
  return map
}

export function frontierDetailsForPuzzle(
  puzzleId: string,
  userItems: ScoredUserItem[],
  byManifold: Map<string, Set<string>>,
): FrontierRecordDetail[] {
  const details: FrontierRecordDetail[] = []
  for (const item of userItems) {
    const manifoldIds: string[] = []
    for (const [manifoldId, ids] of byManifold) {
      if (ids.has(item.id)) manifoldIds.push(manifoldId)
    }
    if (manifoldIds.length > 0) {
      details.push({
        id: item.id,
        solutionName: item.solutionName ?? null,
        puzzleId,
        manifoldIds,
      })
    }
  }
  return details
}

function sortDetails(records: FrontierRecordDetail[]): FrontierRecordDetail[] {
  return records.sort((a, b) =>
    a.puzzleId === b.puzzleId
      ? (a.solutionName ?? '').localeCompare(b.solutionName ?? '')
      : a.puzzleId.localeCompare(b.puzzleId),
  )
}

// Replace one puzzle's entries in an existing summary with freshly
// computed details (e.g. from a bypass fetch in the chart view), keeping
// all other puzzles untouched and recomputing the green count.
export function mergeFrontierForPuzzle(
  prev: UserFrontierSummary,
  puzzleId: string,
  details: FrontierRecordDetail[],
): UserFrontierSummary {
  const others = prev.records.filter((r) => r.puzzleId !== puzzleId)
  const merged = sortDetails([...others, ...details])
  const greenIds = new Set<string>()
  for (const r of merged) greenIds.add(r.id)
  return { greenCount: greenIds.size, records: merged }
}

// Fetch leaderboards and compute frontier details for the given subset of
// puzzles only. Used incrementally when a single upload touches a few
// puzzles, so unchanged puzzles are neither re-fetched nor recomputed.
// Puzzles whose leaderboard fetch fails are absent from the returned map;
// callers may then keep their previously computed entries intact (unlike a
// full rebuild, where a failure simply yields no entries).
export async function summarizeUserFrontierPuzzles(
  userItems: ScoredUserItem[],
  puzzleIds: Set<string>,
  onProgress?: (info: FrontierProgressInfo) => void,
): Promise<Map<string, FrontierRecordDetail[]>> {
  const byPuzzle = new Map<string, ScoredUserItem[]>()
  for (const u of userItems) {
    if (!puzzleIds.has(u.puzzleId)) continue
    let arr = byPuzzle.get(u.puzzleId)
    if (!arr) {
      arr = []
      byPuzzle.set(u.puzzleId, arr)
    }
    arr.push(u)
  }

  const result = new Map<string, FrontierRecordDetail[]>()
  const puzzles = [...byPuzzle.entries()]
  const total = puzzles.length
  let done = 0
  let cacheHits = 0

  const report = () => onProgress?.({ done, total, cacheHits })

  await Promise.all(
    puzzles.map(async ([puzzleId, items]) => {
      try {
        // Batch-upload path: use the Worker edge cache (30 min TTL) so a
        // burst of N puzzles reuses entries fetched by this or other users.
        const { data: lbRecords, cache } = await fetchRecordsWithStatus(puzzleId, { useCache: true })
        if (cache === 'hit') cacheHits++
        const type = asOmType(lbRecords[0]?.puzzle.type)
          ?? asOmType((await getPuzzleMeta(puzzleId).catch(() => undefined))?.type)
          ?? asOmType(items.find((item) => asOmType(item.puzzleType))?.puzzleType)
        if (!type) return
        const scores = lbRecords.flatMap((r) => r.score ? [r.score] : [])
        const byManifold = computeUserFrontierByManifold(type, scores, items)
        result.set(puzzleId, frontierDetailsForPuzzle(puzzleId, items, byManifold))
      } catch {
        // Keep the last known result when the leaderboard is unavailable.
      } finally {
        done++
        report()
      }
    }),
  )

  return result
}
