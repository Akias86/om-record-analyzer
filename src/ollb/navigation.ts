import type { MouseEvent } from 'react'
import { puzzleHash } from '../lib/routes'

export function replayHash(puzzle: string, id: string | number) {
  return puzzleHash(puzzle, { kind: 'record', value: String(id) })
}

export function readRoute(hash: string, state: { ollb?: string } | null) {
  const page = hash === '#/recent' ? 'recent' : hash === '#/weekly' ? 'weekly' : null
  const match = /^#\/puzzle\/(P\d{3}b?)(?:\?record=([1-9]\d*))?$/.exec(hash)
  const puzzleId = match?.[1]
  const recordId = match?.[2] ? Number(match[2]) : undefined
  const invalid = (!match && !page && !['', '#', '#/'].includes(hash))
    || (recordId !== undefined && !Number.isSafeInteger(recordId))
  const source = recordId && state?.ollb
  const view = source === 'overview' || source === 'recent' || source === 'weekly'
    ? source : page ?? (puzzleId ? 'detail' : 'overview')
  return {
    puzzleId, recordId, invalid, view, internal: !!source,
  } as const
}

export function followReplay(event: MouseEvent<HTMLAnchorElement>, onPlay: (hash: string) => void) {
  if (event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
  event.preventDefault()
  onPlay(event.currentTarget.hash)
}
