import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { getPuzzleMap } from '../api/om'
import { ollbScore, puzzleType, type Puzzle } from '../ollb/api'
import { parseSolutionMeta, formatFullScore, verifyBatch } from '../lib/verify'
import type { BatchInput, SolutionMeta } from '../lib/verify'
import { canReuseUserScore, USER_SCORE_VERSION } from '../lib/scores'
import { genId } from '../lib/genId'
import { clearUserSolutionFiles, isOllbPage, loadRecords, readUserSolutions, saveUserSolution, sha256 } from '../lib/userSolutionFiles'
import type { UserSolutionRecord } from '../lib/userSolutionFiles'
import { summarizeUserFrontierPuzzles, mergeFrontierForPuzzle } from '../lib/userFrontier'
import type { UserFrontierSummary, FrontierProgressInfo, FrontierRecordDetail } from '../lib/userFrontier'

export type { UserSolutionRecord } from '../lib/userSolutionFiles'

interface UploadProgress {
  done: number
  total: number
}

interface UserSolutionsContextValue {
  records: UserSolutionRecord[]
  recordsLoaded: boolean
  uploading: boolean
  progress: UploadProgress | null
  skipped: number
  duplicated: number
  lastUploadTotal: number
  storageWarning: string | null
  frontierSummary: UserFrontierSummary | null
  frontierLoading: boolean
  frontierProgress: FrontierProgressInfo | null
  addFiles: (files: FileList | File[]) => Promise<void>
  clear: () => void
  // Recompute the frontier for a single puzzle using leaderboard records
  // fetched by the chart view (bypass / fresh), and merge the result into
  // the existing summary so the sidebar list reflects the latest data.
  refreshFrontierForPuzzle: (puzzleId: string, details: FrontierRecordDetail[]) => void
}

const FRONTIER_PREFIX = isOllbPage ? 'ollb-user-solutions-frontier:' : 'om-user-solutions-frontier:'
const FRONTIER_STORAGE_KEY = FRONTIER_PREFIX + 'v2'
const FRONTIER_PUZZLE_PREFIX = FRONTIER_PREFIX + 'puzzle:'
const SAVE_WARNING = 'Some solutions could not be saved in this browser. Keep this tab open to use them, or import them again after reloading.'

const UserSolutionsContext = createContext<UserSolutionsContextValue | null>(null)

interface ParsedSolutionFile {
  file: File
  bytes: Uint8Array
  meta: SolutionMeta
  hash: string | null
}

interface PendingSolution {
  id: string
  meta: SolutionMeta
  file: File
  hash: string | null
}

// Index of the record representing the same solution as the parsed file, or
// null for a brand-new solution. Matching uses puzzleId + file name; legacy
// records persisted before the fileName field existed fall back to the
// embedded solution name.
export function findRecordMatch(records: UserSolutionRecord[], parsed: ParsedSolutionFile): number | null {
  const { meta } = parsed
  if (!meta.puzzleId) return null
  for (let i = 0; i < records.length; i++) {
    const r = records[i]
    if (r.puzzleId !== meta.puzzleId) continue
    // Different bytes are a different solution even when the file name matches;
    // replacing it would silently delete the previous upload.
    if (r.hash && parsed.hash && r.hash !== parsed.hash) continue
    if (r.fileName !== undefined) {
      if (r.fileName.toLowerCase() === parsed.file.name.toLowerCase()) return i
    } else if (r.solutionName && meta.solutionName) {
      if (r.solutionName.toLowerCase() === meta.solutionName.toLowerCase()) return i
    }
  }
  return null
}

function loadFrontierSummary(): UserFrontierSummary | null {
  try {
    const raw = localStorage.getItem(FRONTIER_STORAGE_KEY)
    let legacy: UserFrontierSummary | null = null
    try { if (raw) legacy = JSON.parse(raw) } catch { /* use the per-puzzle cache */ }
    let summary = legacy && typeof legacy.greenCount === 'number' && Array.isArray(legacy.records) ? legacy : null
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i)
      if (!key?.startsWith(FRONTIER_PUZZLE_PREFIX)) continue
      try {
        const details: FrontierRecordDetail[] | null = JSON.parse(localStorage.getItem(key) ?? 'null')
        if (Array.isArray(details)) {
          summary = mergeFrontierForPuzzle(summary ?? { greenCount: 0, records: [] }, key.slice(FRONTIER_PUZZLE_PREFIX.length), details)
        }
      } catch { /* keep other puzzles when a cache entry is corrupt */ }
    }
    return summary
  } catch {
    return null
  }
}

function saveFrontierSlice(puzzleId: string, details: FrontierRecordDetail[]): void {
  try {
    const key = FRONTIER_PUZZLE_PREFIX + puzzleId
    const previous = localStorage.getItem(key)
    if (!previous && details.length === 0 && !localStorage.getItem(FRONTIER_STORAGE_KEY)) return
    const next = JSON.stringify(details)
    if (next !== previous) localStorage.setItem(key, next)
  } catch { /* frontier cache unavailable */ }
}

function clearFrontierCache(): void {
  try {
    localStorage.removeItem(FRONTIER_STORAGE_KEY)
    for (let i = localStorage.length - 1; i >= 0; i--) {
      const key = localStorage.key(i)
      if (key?.startsWith(FRONTIER_PUZZLE_PREFIX)) localStorage.removeItem(key)
    }
  } catch { /* frontier cache unavailable */ }
}

export function UserSolutionsProvider({ children, ollb }: { children: ReactNode; ollb?: Puzzle[] }) {
  const [records, setRecords] = useState<UserSolutionRecord[]>(() => loadRecords())
  const [recordsLoaded, setRecordsLoaded] = useState(false)
  const [uploading, setUploading] = useState(false)
  const [progress, setProgress] = useState<UploadProgress | null>(null)
  const [skipped, setSkipped] = useState(0)
  const [duplicated, setDuplicated] = useState(0)
  const [lastUploadTotal, setLastUploadTotal] = useState(0)
  const [storageWarning, setStorageWarning] = useState<string | null>(null)
  const [frontierSummary, setFrontierSummary] = useState<UserFrontierSummary | null>(() => loadFrontierSummary())
  const [frontierLoading, setFrontierLoading] = useState(false)
  const [frontierProgress, setFrontierProgress] = useState<FrontierProgressInfo | null>(null)
  const runningRef = useRef(false)
  const revision = useRef(0)
  const sessionRecords = useRef(new Map<string, UserSolutionRecord>())
  const cycleLimitHashes = useRef(new Set<string>())
  const frontierSummaryRef = useRef<UserFrontierSummary | null>(null)
  frontierSummaryRef.current = frontierSummary

  const readRecords = useCallback(async () => {
    const stored = await readUserSolutions()
    const merged = new Map(stored.map((record) => [record.id, record]))
    for (const record of sessionRecords.current.values()) merged.set(record.id, record)
    return [...merged.values()]
  }, [])

  useEffect(() => {
    let active = true
    const refresh = async () => {
      if (runningRef.current) return
      const current = revision.current
      try {
        const stored = await readRecords()
        if (active && revision.current === current) {
          setRecords(stored)
          const cached = loadFrontierSummary()
          if (cached && sessionRecords.current.size === 0) setFrontierSummary(cached)
        }
      } catch {
        if (active && revision.current === current) setStorageWarning('Saved solutions could not be read from this browser.')
      } finally {
        if (active) setRecordsLoaded(true)
      }
    }
    void refresh()
    window.addEventListener('focus', refresh)
    return () => {
      active = false
      window.removeEventListener('focus', refresh)
    }
  }, [readRecords])

  const refreshFrontierForPuzzle = useCallback((puzzleId: string, details: FrontierRecordDetail[]) => {
    saveFrontierSlice(puzzleId, details)
    setFrontierSummary((prev) => {
      if (!prev) {
        if (details.length === 0) return null
        return mergeFrontierForPuzzle({ greenCount: 0, records: [] }, puzzleId, details)
      }
      // Skip the state update if this puzzle's slice is unchanged (same ids
      // with the same manifold sets) — avoids spurious re-renders and
      // localStorage writes when the chart re-fetches identical data.
      const prevSlice = prev.records.filter((r) => r.puzzleId === puzzleId)
      const sameSlice =
        prevSlice.length === details.length &&
        prevSlice.every((p) => {
          const d = details.find((x) => x.id === p.id)
          return d !== undefined && d.solutionName === p.solutionName && d.manifoldIds.length === p.manifoldIds.length &&
            d.manifoldIds.every((m) => p.manifoldIds.includes(m))
        })
      if (sameSlice) return prev
      return mergeFrontierForPuzzle(prev, puzzleId, details)
    })
  }, [])

  const addFiles = useCallback(async (files: FileList | File[]) => {
    if (runningRef.current) return
    const all = Array.from(files).filter((f) => f.name.endsWith('.solution'))
    if (all.length === 0) return
    all.sort((a, b) => a.name.localeCompare(b.name))

    runningRef.current = true
    revision.current++
    setUploading(true)
    setSkipped(0)
    setDuplicated(0)
    setLastUploadTotal(all.length)
    setStorageWarning(null)

    let skippedCount = 0
    let duplicatedCount = 0
    const writes: Promise<void>[] = []
    const baseRecords = await readRecords().catch(() => records)
    const merged = new Map(baseRecords.map((record) => [record.id, record]))
    const keepSolution = (file: File, record: UserSolutionRecord & { solutionKey: string }) => {
      merged.set(record.id, record)
      setRecords([...merged.values()])
      writes.push(saveUserSolution(record, file).then((persisted) => {
        if (persisted) sessionRecords.current.delete(record.id)
        else sessionRecords.current.set(record.id, record)
      }))
    }

    try {
      const catalog = ollb && new Map(ollb.map(p => [p.id, { id: p.id, type: puzzleType(p) }]))
      const puzzleMap = catalog ?? await getPuzzleMap().catch(() => null)
      const parsed = await Promise.all(
        all.map(async (file) => {
          const bytes = new Uint8Array(await file.arrayBuffer())
          return { file, bytes, meta: parseSolutionMeta(bytes, puzzleMap), hash: await sha256(bytes) }
        }),
      )

      const pendingInputs: BatchInput[] = []
      const pendingPlans: PendingSolution[] = []
      for (const p of parsed) {
        if (ollb && p.hash && cycleLimitHashes.current.has(p.hash)) {
          skippedCount++
          continue
        }
        const match = findRecordMatch(baseRecords, p)
        const existing = match === null ? undefined : baseRecords[match]
        const expectedType = (p.meta.puzzleId ? puzzleMap?.get(p.meta.puzzleId)?.type : undefined)
          ?? (existing?.hash === p.hash ? existing?.puzzleType : undefined)
        if (existing && expectedType && existing.puzzleType === expectedType && canReuseUserScore(existing, p.hash, !!ollb)) {
          keepSolution(p.file, { ...existing, solutionKey: existing.solutionKey ?? `sha256:${p.hash}` })
          duplicatedCount++
          continue
        }
        // Identical concurrent uploads get the same row without exposing the filename in its link.
        const identity = !existing && p.hash
          ? await sha256(new TextEncoder().encode(JSON.stringify([p.meta.puzzleId, p.file.name.toLowerCase(), p.hash])))
          : null
        pendingPlans.push({ id: existing?.id ?? identity ?? genId(), meta: p.meta, file: p.file, hash: p.hash })
        pendingInputs.push({ bytes: p.bytes, puzzleId: p.meta.puzzleId, victoryOnly: !!ollb })
      }

      if (pendingInputs.length > 0) {
        setProgress({ done: 0, total: pendingInputs.length })

        // Incremental Pareto judging: a puzzle is judged as soon as every
        // solution uploaded for it has finished simulating, so one slow
        // simulation only delays its own puzzle, never the others. Judged
        // slices are merged into the summary as each batch completes.
        const hadSummary = frontierSummaryRef.current !== null
        const pendingByPuzzle = new Map<string, number>()
        const successByPuzzle = new Map<string, number>()
        for (const plan of pendingPlans) {
          const pid = plan.meta.puzzleId
          if (!pid) continue
          pendingByPuzzle.set(pid, (pendingByPuzzle.get(pid) ?? 0) + 1)
        }
        const judgedPuzzles = new Set<string>()
        const readyPuzzles = new Set<string>()
        let judging: Promise<void> | undefined

        function drainJudging() {
          if (judging || readyPuzzles.size === 0) return
          setFrontierLoading(true)
          judging = (async () => {
            while (readyPuzzles.size > 0) {
              const batch = new Set(readyPuzzles)
              readyPuzzles.clear()
              for (const pid of batch) judgedPuzzles.add(pid)
              setFrontierProgress({ done: 0, total: batch.size, cacheHits: 0 })
              await Promise.all(writes)
              const candidates = await readRecords().catch(() => [...merged.values()])
              const byPuzzle = await summarizeUserFrontierPuzzles(candidates, batch, setFrontierProgress, ollb)
              for (const [pid, details] of byPuzzle) refreshFrontierForPuzzle(pid, details)
            }
          })().finally(() => { judging = undefined })
        }

        try {
          await verifyBatch(
            pendingInputs,
            (index, result) => {
              const plan = pendingPlans[index]
              const pid = plan.meta.puzzleId
              if (pid) {
                const left = (pendingByPuzzle.get(pid) ?? 1) - 1
                if (left <= 0) pendingByPuzzle.delete(pid)
                else pendingByPuzzle.set(pid, left)
              }
              if (!result?.passed || !result.score || !result.puzzleId || (ollb && result.score.overlap)) {
                if (ollb && plan.hash && result?.limitReached) cycleLimitHashes.current.add(plan.hash)
                skippedCount++
              } else {
                const score = ollb ? ollbScore(result.score) : result.score
                keepSolution(plan.file, {
                  id: plan.id,
                  solutionKey: plan.hash ? `sha256:${plan.hash}` : genId(),
                  puzzleId: result.puzzleId,
                  puzzleType: result.puzzleType ?? '',
                  solutionName: plan.meta.solutionName ?? (ollb ? plan.file.name : null),
                  fileName: plan.file.name,
                  hash: plan.hash ?? undefined,
                  scoreVersion: USER_SCORE_VERSION,
                  score,
                  fullScore: formatFullScore(score, result.puzzleType ?? undefined),
                })
                successByPuzzle.set(result.puzzleId, (successByPuzzle.get(result.puzzleId) ?? 0) + 1)
              }
              // All solutions uploaded for this puzzle finished and at
              // least one landed: judge it now instead of at batch end.
              if (pid && !pendingByPuzzle.has(pid) && (successByPuzzle.get(pid) ?? 0) > 0) {
                readyPuzzles.add(pid)
                drainJudging()
              }
            },
            (done, total) => setProgress({ done, total }),
            undefined,
            catalog,
          )
        } finally {
          // Without a summary to build on (first upload / cleared storage),
          // puzzles this upload did not judge still need a pass so the
          // summary ends up covering every puzzle.
          if (!hadSummary) {
            for (const r of merged.values()) {
              if (!judgedPuzzles.has(r.puzzleId) && !readyPuzzles.has(r.puzzleId)) readyPuzzles.add(r.puzzleId)
            }
          }
          while (judging || readyPuzzles.size > 0) {
            drainJudging()
            await judging
          }
        }
      }
    } catch {
      if (writes.length === 0) skippedCount = all.length
    }

    await Promise.all(writes)
    setRecords(await readRecords().catch(() => [...merged.values()]))
    const cached = loadFrontierSummary()
    if (sessionRecords.current.size > 0) setStorageWarning(SAVE_WARNING)
    else if (cached) setFrontierSummary(cached)
    setFrontierLoading(false)
    setFrontierProgress(null)
    setRecordsLoaded(true)
    setSkipped(skippedCount)
    setDuplicated(duplicatedCount)
    setUploading(false)
    setProgress(null)
    runningRef.current = false
  }, [records, readRecords, refreshFrontierForPuzzle, ollb])

  const clear = useCallback(async () => {
    if (runningRef.current) return
    runningRef.current = true
    revision.current++
    const cleared = await clearUserSolutionFiles()
    const sessionIds = new Set(sessionRecords.current.keys())
    sessionRecords.current.clear()
    cycleLimitHashes.current.clear()
    if (!cleared) {
      if (sessionIds.size > 0) {
        setRecords(await readUserSolutions().catch(() => records.filter((record) => !sessionIds.has(record.id))))
      }
      setStorageWarning('The browser could not clear saved solutions. Try again when storage is available.')
      runningRef.current = false
      return
    }
    setRecords([])
    setStorageWarning(null)
    setSkipped(0)
    setDuplicated(0)
    setLastUploadTotal(0)
    setFrontierSummary(null)
    clearFrontierCache()
    runningRef.current = false
  }, [records])

  const visibleFrontier = useMemo(() => {
    if (!frontierSummary) return null
    const ids = new Set(records.map((record) => record.id))
    const visible = frontierSummary.records.filter((record) => ids.has(record.id))
    return { greenCount: visible.length, records: visible }
  }, [frontierSummary, records])

  const value = useMemo<UserSolutionsContextValue>(
    () => ({ records, recordsLoaded, uploading, progress, skipped, duplicated, lastUploadTotal, storageWarning, frontierSummary: visibleFrontier, frontierLoading, frontierProgress, addFiles, clear, refreshFrontierForPuzzle }),
    [records, recordsLoaded, uploading, progress, skipped, duplicated, lastUploadTotal, storageWarning, visibleFrontier, frontierLoading, frontierProgress, addFiles, clear, refreshFrontierForPuzzle],
  )

  return <UserSolutionsContext.Provider value={value}>{children}</UserSolutionsContext.Provider>
}

export function useUserSolutions(): UserSolutionsContextValue {
  const ctx = useContext(UserSolutionsContext)
  if (!ctx) throw new Error('useUserSolutions must be used within UserSolutionsProvider')
  return ctx
}
