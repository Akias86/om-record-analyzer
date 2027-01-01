import type { OmScoreDTO } from '../types'
import { normalizeScore } from './scores'
import { formatFullScore } from './verify/format'

const path = globalThis.location?.pathname
export const isOllbPage = path === '/llm/' || path === '/llm'
const DATABASE = isOllbPage ? 'ollb-user-solution-files' : 'om-user-solution-files'
const FILES = 'solutions'
const RECORDS = 'records'
const LEGACY_KEY = 'om-user-solutions'

export interface UserSolutionRecord {
  id: string
  puzzleId: string
  puzzleType: string
  solutionName: string | null
  fileName?: string
  solutionKey?: string
  hash?: string
  scoreVersion?: number
  score: OmScoreDTO
  fullScore: string
}

export async function sha256(bytes: Uint8Array): Promise<string | null> {
  const subtle = typeof crypto !== 'undefined' ? crypto.subtle : undefined
  if (!subtle) return null
  try {
    const digest = await subtle.digest('SHA-256', bytes.buffer as ArrayBuffer)
    return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('')
  } catch {
    return null
  }
}

export function loadRecords(): UserSolutionRecord[] {
  if (isOllbPage) return []
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(LEGACY_KEY) ?? '[]')
    if (!Array.isArray(parsed)) return []
    return (parsed as UserSolutionRecord[]).flatMap((record) => {
      try {
        if (typeof record.id !== 'string' || typeof record.puzzleId !== 'string') return []
        const score = normalizeScore(record.score)
        return [{ ...record, score, fullScore: formatFullScore(score, record.puzzleType) }]
      } catch { return [] }
    })
  } catch {
    return []
  }
}

let database: Promise<IDBDatabase> | null = null
// Retain files during a write, or for this session if persistence is unavailable.
const sessionFiles = new Map<string, Blob>()

function openDatabase(): Promise<IDBDatabase> {
  if (!database) {
    database = new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open(DATABASE, 2)
      let blocked = false
      request.onupgradeneeded = (event) => {
        if (event.oldVersion === 0) request.result.createObjectStore(FILES)
        const records = request.result.createObjectStore(RECORDS)
        records.createIndex('solutionKey', 'solutionKey')
        for (const record of loadRecords()) records.put(record, record.id)
      }
      request.onerror = () => reject(request.error)
      request.onblocked = () => { blocked = true; reject(new Error('Solution storage is blocked')) }
      request.onsuccess = () => {
        if (blocked) { request.result.close(); return }
        request.result.onversionchange = () => { request.result.close(); database = null }
        resolve(request.result)
      }
    }).catch((error) => { database = null; throw error })
  }
  return database
}

async function transaction<T>(stores: string[], mode: IDBTransactionMode, run: (tx: IDBTransaction) => T): Promise<T> {
  const db = await openDatabase()
  return new Promise<T>((resolve, reject) => {
    const tx = db.transaction(stores, mode)
    tx.onerror = () => reject(tx.error ?? new Error('Solution storage request failed'))
    tx.onabort = () => reject(tx.error ?? new Error('Solution storage transaction aborted'))
    try {
      const result = run(tx)
      tx.oncomplete = () => resolve(result)
    } catch (error) {
      tx.abort()
      reject(error)
    }
  })
}

export async function readUserSolutions(): Promise<UserSolutionRecord[]> {
  const request = await transaction([RECORDS], 'readonly', (tx) => tx.objectStore(RECORDS).getAll())
  // The upgrade has committed by this point. Never retire the legacy data on a failed open.
  if (!isOllbPage) {
    try { localStorage.removeItem(LEGACY_KEY) } catch { /* legacy storage unavailable */ }
  }
  return request.result
}

export async function saveUserSolution(record: UserSolutionRecord & { solutionKey: string }, file: Blob): Promise<boolean> {
  const key = record.solutionKey
  sessionFiles.set(key, file)
  try {
    await transaction([RECORDS, FILES], 'readwrite', (tx) => {
      const records = tx.objectStore(RECORDS)
      const files = tx.objectStore(FILES)
      const previous = records.get(record.id)
      previous.onsuccess = () => {
        const older: UserSolutionRecord | undefined = previous.result
        // A concurrent upload with missing metadata must not downgrade a known score.
        const saved = !record.puzzleType && older?.puzzleType && older.hash === record.hash
          ? { ...older, solutionKey: key }
          : record
        records.put(saved, saved.id)
        files.put(file, key)
        const oldKey = older?.solutionKey
        if (!oldKey || oldKey === key) return
        const references = records.index('solutionKey').count(oldKey)
        references.onsuccess = () => {
          if (references.result === 0) files.delete(oldKey)
        }
      }
    })
    if (sessionFiles.get(key) === file) sessionFiles.delete(key)
    return true
  } catch {
    return false
  }
}

export async function readUserSolutionFile(key: string): Promise<ArrayBuffer | null> {
  let file = sessionFiles.get(key)
  if (!file) {
    try { file = (await transaction([FILES], 'readonly', (tx) => tx.objectStore(FILES).get(key))).result }
    catch { return null }
  }
  // Each call gets its own buffer: transferring it to a player must not detach
  // the stored file or break subsequent downloads, previews and replays.
  return file instanceof Blob ? file.arrayBuffer() : null
}

export async function clearUserSolutionFiles(): Promise<boolean> {
  sessionFiles.clear()
  try {
    await transaction([FILES, RECORDS], 'readwrite', (tx) => {
      tx.objectStore(FILES).clear()
      tx.objectStore(RECORDS).clear()
    })
    return true
  } catch {
    return false
  }
}
