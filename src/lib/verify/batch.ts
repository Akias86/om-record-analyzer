import { prefetchPuzzles, type PuzzleCatalog } from './puzzle'
import { verifyInPool } from './workerPool'
import type { PartialListener, VerifySolutionResult } from './types'

export interface BatchInput {
  bytes: Uint8Array
  puzzleId: string | null
  victoryOnly?: boolean
}

const SKIP_NO_PUZZLE: VerifySolutionResult = {
  puzzleId: null,
  puzzleType: null,
  passed: false,
  score: null,
  error: 'Could not identify puzzle from solution file',
  analysis: null,
}

export async function verifyBatch(
  inputs: BatchInput[],
  onResult?: (index: number, result: VerifySolutionResult) => void,
  onProgress?: (done: number, total: number) => void,
  onPartial?: (index: number, partial: Parameters<NonNullable<PartialListener>>[0]) => void,
  catalog?: PuzzleCatalog,
): Promise<VerifySolutionResult[]> {
  const results: VerifySolutionResult[] = new Array(inputs.length)
  const validIndices: number[] = []
  const validPuzzleIds = new Set<string>()
  const total = inputs.length
  let done = 0

  const report = (index: number, result: VerifySolutionResult): void => {
    results[index] = result
    done++
    onResult?.(index, result)
    onProgress?.(done, total)
  }

  for (let i = 0; i < inputs.length; i++) {
    const { puzzleId } = inputs[i]
    if (!puzzleId) {
      report(i, SKIP_NO_PUZZLE)
      continue
    }
    validIndices.push(i)
    validPuzzleIds.add(puzzleId)
  }

  if (validIndices.length === 0) return results

  const { bytes: puzzleBytesMap, types: puzzleTypeMap } = await prefetchPuzzles(validPuzzleIds, catalog)

  await Promise.all(
    validIndices.map(async (i) => {
      const { bytes: solutionBytes, puzzleId, victoryOnly } = inputs[i]
      const pid = puzzleId as string
      const puzzleBytes = puzzleBytesMap.get(pid)
      if (!puzzleBytes) {
        report(i, {
          puzzleId: null,
          puzzleType: null,
          passed: false,
          score: null,
          error: `puzzle file not found: ${pid}`,
          analysis: null,
        })
        return
      }
      const puzzleType = puzzleTypeMap.get(pid) ?? ''
      const result = await verifyInPool(
        { puzzleId: pid, puzzleType, solutionBytes, puzzleBytes, victoryOnly },
        onPartial ? (partial) => onPartial(i, partial) : undefined,
      )
      report(i, result)
    }),
  )

  return results
}
