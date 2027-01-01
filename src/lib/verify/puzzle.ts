import { getPuzzleMap, getPuzzleMeta } from '../../api/om'

export type PuzzleCatalog = ReadonlyMap<string, { id: string; type: string }>

const puzzleBytesCache = new Map<string, Promise<Uint8Array>>()

async function fetchPuzzleBytes(puzzleId: string): Promise<Uint8Array> {
  let p = puzzleBytesCache.get(puzzleId)
  if (!p) {
    p = (async () => {
      const res = await fetch(`/puzzles/${encodeURIComponent(puzzleId)}.puzzle`)
      if (!res.ok) throw new Error(`puzzle file not found: ${puzzleId}`)
      return new Uint8Array(await res.arrayBuffer())
    })()
    puzzleBytesCache.set(puzzleId, p)
    p.catch(() => puzzleBytesCache.delete(puzzleId))
  }
  return p
}

export async function prefetchPuzzles(ids: Iterable<string>, catalog?: PuzzleCatalog): Promise<{
  bytes: Map<string, Uint8Array>
  types: Map<string, string>
}> {
  const unique = [...new Set(ids)]

  // A supplied catalog is authoritative even when empty. Only the community
  // board falls back to per-ID requests if its puzzle list is unavailable.
  const puzzleMap = catalog ?? await getPuzzleMap().catch(() => null)
  const valid = puzzleMap && (catalog || puzzleMap.size)
    ? unique.filter((id) => puzzleMap.get(id)?.id === id)
    : unique

  const bytes = new Map<string, Uint8Array>()
  const types = new Map<string, string>()
  await Promise.all(
    valid.map(async (id) => {
      try {
        bytes.set(id, await fetchPuzzleBytes(id))
      } catch {
        /* missing puzzle file */
      }
      try {
        const meta = catalog ? catalog.get(id) : await getPuzzleMeta(id)
        types.set(id, meta?.type ?? '')
      } catch {
        types.set(id, '')
      }
    }),
  )
  return { bytes, types }
}
