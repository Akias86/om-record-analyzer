import type { CollectionTreeNode } from '../api/om'
import { formatFullScore } from '../lib/verify/format'
import type { OmRecordDTO, OmScoreDTO } from '../types'

export interface Puzzle {
  id: string
  name: string
  type: 'normal' | 'polymer' | 'production'
  polymerType?: 'POLYMER_HEIGHT' | 'POLYMER_WIDTH' | 'POLYMER_SKEW'
  collection: string
  group: string
}

interface Summary {
  id: number
  score: { G: number; C: number; A: number; I: number; T: boolean }
}

interface Entry extends Summary {
  puzzleId: string
  active: boolean
  comment: string | null
}

interface HistoryPage {
  puzzle: string | null
  records: (Entry & { enteredAt: number })[]
  nextBefore: number | null
}

interface WeeklyResponse {
  puzzleId: string
  startsAt: number
  endsAt: number
  order: string
  round: number
  randomness: string
  rankings: (Summary & { rank: number; author?: string })[]
}

interface Ranking {
  id: string
  champions: Record<string, number | null>
}

export interface OverviewPuzzle extends Puzzle {
  winners: Map<string, Summary>
}

export interface Row extends OmRecordDTO {
  categoryIds: string[]
  id: string
  score: OmScoreDTO
  active: boolean
}

export const columns = (production: boolean) => production
  ? ['GC', 'CG', 'IG', 'IC', 'Sum']
  : ['GC', 'GA', 'CG', 'CA', 'AG', 'AC', 'Sum']

export function scoreText({ G, C, A, I }: Summary['score'], production: boolean) {
  return production ? `${G}g/${C}c/${I}i` : `${G}g/${C}c/${A}a`
}

export const chapter = (p: Puzzle) => `${p.collection} · ${p.group}`
export const puzzleType = (p: Puzzle) => p.polymerType ?? p.type.toUpperCase()

export function puzzleTree(puzzles: Puzzle[]): CollectionTreeNode[] {
  return Array.from(Map.groupBy(puzzles, p => p.collection), ([collection, entries]) => ({
    id: collection, displayName: collection,
    groups: Array.from(Map.groupBy(entries, chapter), ([id, group]) => ({
      id, collectionId: collection, displayName: group[0].group,
      puzzles: group.map(p => ({ id: p.id, displayName: p.name, type: puzzleType(p) })),
    })),
  }))
}

function fetchOllb(path: string, signal?: AbortSignal) {
  return fetch('/api/ollb' + path, { signal })
}

function readJson<T>(response: Response): Promise<T> {
  if (response.status === 504) throw new Error('OLLB request timed out')
  if (!response.ok) throw new Error(`OLLB request failed (HTTP ${response.status})`)
  return response.json()
}

async function request<T>(path: string, signal?: AbortSignal): Promise<T> {
  return readJson<T>(await fetchOllb(path, signal))
}

function checkPuzzle(p: Puzzle) {
  if (!/^P\d{3}b?$/.test(p.id) || !['normal', 'polymer', 'production'].includes(p.type)
      || (p.polymerType !== undefined && (p.type !== 'polymer'
        || !['POLYMER_HEIGHT', 'POLYMER_WIDTH', 'POLYMER_SKEW'].includes(p.polymerType)))
      || ![p.name, p.collection, p.group].every(s => typeof s === 'string' && s.length)) {
    throw new Error('Invalid OLLB puzzle')
  }
}

function checkRecord({ id, score }: Summary) {
  if (!Number.isSafeInteger(id) || id < 1 || typeof score?.T !== 'boolean'
      || ![score.G, score.C, score.A, score.I].every(n => Number.isSafeInteger(n) && n >= 0)) {
    throw new Error('Invalid OLLB record')
  }
}

export async function getPuzzles(signal: AbortSignal) {
  const { puzzles } = await request<{ puzzles: Puzzle[] }>('/puzzles', signal)
  puzzles.forEach(checkPuzzle)
  return puzzles
}

export async function getWeeklyChallenge(
  puzzles: Puzzle[], signal: AbortSignal, week: 'current' | 'previous' = 'current', showAuthor = false,
) {
  const query = new URLSearchParams()
  if (week === 'previous') query.set('week', week)
  if (showAuthor) query.set('showAuthor', 'true')
  const response = await fetchOllb('/challenges/weekly' + (query.size ? '?' + query : ''), signal)
  if (response.status === 404 && week === 'previous') return null
  if (response.status === 503) {
    const delay = response.headers.get('Retry-After')
    throw new Error('The challenge draw is not ready. ' + (delay ? `Retry in ${delay} seconds.` : 'Try again soon.'))
  }
  const { puzzleId, startsAt, endsAt, order, round, randomness, rankings } = await readJson<WeeklyResponse>(response)
  const puzzle = puzzles.find(p => p.id === puzzleId)
  const start = new Date(startsAt)
  const end = new Date(endsAt)
  const metrics = typeof order === 'string' ? [...order.replace(/^T/, '')] : []
  const expected = puzzle?.type === 'production' ? 'CGI' : 'ACGI'
  if (!puzzle || !Number.isSafeInteger(startsAt) || !Number.isSafeInteger(endsAt) || !(start < end)
      || metrics.toSorted().join('') !== expected
      || !Number.isSafeInteger(round) || round < 1 || typeof randomness !== 'string' || !/^[0-9a-f]{64}$/.test(randomness)
      || !Array.isArray(rankings)) {
    throw new Error('Invalid OLLB weekly challenge')
  }
  // Weekly standings include records that have since left the puzzle frontier.
  const ids = new Set<number>()
  const rows = rankings.map((entry, i) => {
    checkRecord(entry)
    const { rank, id, score, author } = entry
    if (rank !== i + 1 || ids.has(id) || (order.startsWith('T') && !score.T)
        || (showAuthor && typeof author !== 'string')) {
      throw new Error('Invalid OLLB weekly ranking')
    }
    ids.add(id)
    return {
      rank, id, score, author: showAuthor ? author : undefined,
      fullFormattedScore: formatFullScore(fromScore(score), puzzleType(puzzle)),
    }
  })
  return { puzzle, start, end, order, metrics: metrics as ('G' | 'C' | 'A' | 'I')[], round, randomness, rows }
}

export async function getRecent(puzzles: Puzzle[], signal: AbortSignal, before?: number | null) {
  const path = before == null ? '/records/history' : `/records/history?before=${before}`
  const { puzzle: filter, records, nextBefore } = await request<HistoryPage>(path, signal)
  if (filter !== null || (nextBefore !== null && (!records.length || nextBefore !== records.at(-1)?.id))) {
    throw new Error('Invalid recent OLLB cursor')
  }
  const byId = new Map(puzzles.map(p => [p.id, p]))
  let upper = before ?? Infinity
  const rows = records.map(entry => {
    const puzzle = byId.get(entry.puzzleId)
    const time = new Date(entry.enteredAt)
    if (entry.id >= upper || !puzzle || !Number.isSafeInteger(entry.enteredAt) || !Number.isFinite(time.getTime())) {
      throw new Error('Invalid recent OLLB record')
    }
    upper = entry.id
    return { ...toRow(puzzle, entry, []), time }
  })
  return { rows, nextBefore }
}

export async function getChampions(signal: AbortSignal): Promise<OverviewPuzzle[]> {
  type Ranked = Puzzle & { manifolds: Ranking[]; records: Summary[] }
  const { puzzles } = await request<{ puzzles: Ranked[] }>('/champions', signal)
  return puzzles.map(({ manifolds, records, ...p }) => {
    checkPuzzle(p)
    records.forEach(checkRecord)
    const byId = new Map(records.map(r => [r.id, r]))
    const winners = new Map<string, Summary>()
    const ranking = manifolds.find(m => m.id === (p.type === 'production' ? '@iV' : '@aV'))
    if (!ranking) throw new Error('Missing OLLB standings')
    for (const [category, id] of Object.entries(ranking.champions)) {
      if (id === null) continue
      const record = byId.get(id)
      if (!record) throw new Error('Missing champion record')
      winners.set(category, record)
    }
    return { ...p, winners }
  })
}

// Keep local and published rows on the same five first-victory metrics.
export function ollbScore({ cost, cycles, area, instructions, trackless }:
  Pick<OmScoreDTO, 'cost' | 'cycles' | 'area' | 'instructions' | 'trackless'>): OmScoreDTO {
  return {
    cost, cycles, area, instructions, trackless, overlap: false,
    height: null, width: null, boundingHex: null, rate: null, looping: null,
    areaINF: null, heightINF: null, widthINF: null, boundingHexINF: null,
  }
}

function fromScore({ G, C, A, I, T }: Summary['score']) {
  return ollbScore({ cost: G, cycles: C, area: A, instructions: I, trackless: T })
}

function toRow(p: Puzzle, entry: Entry, categories: string[]): Row {
  checkRecord(entry)
  if (entry.puzzleId !== p.id || typeof entry.active !== 'boolean') throw new Error('Invalid OLLB record')
  const { id, active, comment } = entry
  const score = fromScore(entry.score)
  const type = puzzleType(p)
  const formatted = formatFullScore(score, type)
  return {
    id: String(id), active, comment: typeof comment === 'string' ? comment : null,
    puzzle: {
      id: p.id, displayName: p.name, type, altIds: [],
      group: { id: chapter(p), displayName: p.group, collectionId: p.collection },
    },
    score,
    smartFormattedScore: formatted, fullFormattedScore: formatted,
    categoryIds: categories, smartFormattedCategories: categories.join(' · '),
    gif: null, solution: `/api/ollb/records/${id}/file`, lastModified: null,
  }
}

export async function getFrontier(p: Puzzle, signal?: AbortSignal) {
  type Frontier = { puzzle: string; manifolds: (Ranking & { records: Entry[] })[] }
  const data = await request<Frontier>(`/puzzles/${p.id}/frontier`, signal)
  if (data.puzzle !== p.id) throw new Error('Wrong puzzle in OLLB response')
  if (!data.manifolds.some(m => m.id === (p.type === 'production' ? '@iV' : '@aV'))) {
    throw new Error('Missing OLLB frontier')
  }
  const rows = new Map<number, Row>()
  for (const { records, champions } of data.manifolds) {
    for (const entry of records) {
      if (!entry.active) throw new Error('Inactive record in OLLB frontier')
      if (!rows.has(entry.id)) rows.set(entry.id, toRow(p, entry, []))
    }
    for (const [category, id] of Object.entries(champions)) {
      if (id === null) continue
      const row = rows.get(id)
      if (!row) throw new Error('Missing champion record')
      row.categoryIds.push(category)
      row.smartFormattedCategories = row.categoryIds.join(' · ')
    }
  }
  return [...rows.values()]
}

// History is newest first with an exclusive upper bound. A gap is not a match.
export async function getPastRecord(p: Puzzle, id: number, signal: AbortSignal) {
  if (!Number.isSafeInteger(id) || id < 1) return null
  const before = id === Number.MAX_SAFE_INTEGER ? '' : `before=${id + 1}&`
  const data = await request<HistoryPage>(`/records/history?puzzle_id=${p.id}&${before}limit=1`, signal)
  const entry = data.records[0]
  if (data.puzzle !== p.id || entry?.puzzleId !== p.id || entry.id !== id) return null
  return toRow(p, entry, [])
}
