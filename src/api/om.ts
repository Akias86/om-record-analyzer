import type { OmRecordDTO } from '../types'
import { normalizeScore } from '../lib/scores'

const BASE = '/api/om'
const PUZZLES_URL = `${BASE}/puzzles`
const PUZZLES_CACHE_KEY = `om-cache:${PUZZLES_URL}`
const PUZZLES_TTL = 24 * 60 * 60 * 1000

// Cache status reported by the Worker via the `x-om-cache` response header.
// `hit` = served from the Worker edge cache, `miss` = fetched upstream and
// stored, `bypass` = client asked for fresh data (chart view), fetched
// upstream and the cache was refreshed.
type CacheStatus = 'hit' | 'miss' | 'bypass'

interface RequestOptions {
  useCache?: boolean
}

interface RecordsResult {
  data: OmRecordDTO[]
  cache: CacheStatus
}

async function request(url: string, useCache = true) {
  // Browsers may set Cache-Control on reload. Only an explicit header should bypass the Worker cache.
  const res = await fetch(url, useCache ? undefined : { headers: { 'X-OM-Bypass-Cache': '1' } })
  if (!res.ok) throw new Error(`API error: ${res.status}`)
  return res
}

const inflight = new Map<string, Promise<RecordsResult>>()

// Records bypass the localStorage cache; the Worker edge cache (30 min TTL)
// is the source of truth so the returned `x-om-cache` status is meaningful.
export function fetchRecords(puzzleId: string, options?: RequestOptions): Promise<OmRecordDTO[]> {
  return fetchRecordsWithStatus(puzzleId, options).then(({ data }) => data)
}

export async function fetchRecordsWithStatus(puzzleId: string, { useCache = true }: RequestOptions = {}): Promise<RecordsResult> {
  const url = `${BASE}/puzzle/${encodeURIComponent(puzzleId)}/records?includeFrontier=true`
  // The chart's fresh request must never reuse a cached batch lookup.
  const key = useCache ? url : `${url}#fresh`
  const pending = inflight.get(key)
  if (pending) return pending

  const result = request(url, useCache).then(async (res): Promise<RecordsResult> => {
    const records: OmRecordDTO[] = await res.json()
    const status = res.headers.get('x-om-cache')
    return {
      data: records.map((record) => ({ ...record, score: record.score ? normalizeScore(record.score) : null })),
      cache: status === 'hit' || status === 'bypass' ? status : 'miss',
    }
  })
  inflight.set(key, result)
  try {
    return await result
  } finally {
    inflight.delete(key)
  }
}

interface PuzzleTreeNode {
  id: string
  displayName: string
  type: string
}

interface OmPuzzleListDTO extends PuzzleTreeNode {
  group: {
    id: string
    displayName: string
    collection: {
      id: string
      displayName: string
    }
  }
  altIds?: string[]
}

async function fetchPuzzleList(): Promise<OmPuzzleListDTO[]> {
  try {
    const raw = localStorage.getItem(PUZZLES_CACHE_KEY)
    if (raw) {
      const { data, timestamp } = JSON.parse(raw)
      if (Array.isArray(data) && Date.now() - timestamp < PUZZLES_TTL) return data
    }
  } catch { /* storage unavailable or invalid */ }
  const res = await request(PUZZLES_URL)
  const data: OmPuzzleListDTO[] = await res.json()
  try {
    localStorage.setItem(PUZZLES_CACHE_KEY, JSON.stringify({ data, timestamp: Date.now() }))
  } catch { /* storage unavailable or full */ }
  return data
}

let puzzleMapPromise: Promise<Map<string, OmPuzzleListDTO>> | null = null

// Index official puzzle IDs and the older IDs found in solution headers.
export function getPuzzleMap(): Promise<Map<string, OmPuzzleListDTO>> {
  if (!puzzleMapPromise) {
    puzzleMapPromise = fetchPuzzleList().then((list) => {
      const map = new Map(list.map(p => [p.id, p]))
      for (const p of list) {
        for (const alias of p.altIds ?? []) {
          if (!map.has(alias)) map.set(alias, p)
        }
      }
      return map
    })
    puzzleMapPromise.catch(() => {
      puzzleMapPromise = null
    })
  }
  return puzzleMapPromise
}

export async function getPuzzleMeta(id: string) {
  const meta = (await getPuzzleMap()).get(id)
  return meta?.id === id ? meta : undefined
}

interface GroupTreeNode {
  id: string
  displayName: string
  collectionId: string
  puzzles: PuzzleTreeNode[]
}

export interface CollectionTreeNode {
  id: string
  displayName: string
  groups: GroupTreeNode[]
}

let treePromise: Promise<CollectionTreeNode[]> | null = null

export function getPuzzleTree(): Promise<CollectionTreeNode[]> {
  if (!treePromise) {
    treePromise = getPuzzleMap().then((map) => {
      // Legacy aliases point to the same objects as their official IDs.
      const puzzles = new Set(map.values())
      return Array.from(Map.groupBy(puzzles, p => p.group.collection.id), ([collectionId, entries]) => ({
        id: collectionId, displayName: entries[0].group.collection.displayName,
        groups: Array.from(Map.groupBy(entries, p => p.group.id), ([id, group]) => ({
          id, collectionId, displayName: group[0].group.displayName,
          puzzles: group.map(({ id, displayName, type }) => ({ id, displayName, type })),
        })),
      }))
    })
    treePromise.catch(() => { treePromise = null })
  }
  return treePromise
}
