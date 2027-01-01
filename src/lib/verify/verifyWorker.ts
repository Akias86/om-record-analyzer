import { loadVerifier } from './verifier'
import { runVerification } from './run'
import type { VerifyPartial, VerifySolutionResult } from './types'
import type { PoolTask } from './workerPool'

type InMessage =
  | { type: 'init'; module?: WebAssembly.Module }
  | (PoolTask & { id: number })

interface WorkerResponse {
  id: number
  result: VerifySolutionResult
}

interface WorkerPartial {
  id: number
  partial: VerifyPartial
}

const ctx = self as unknown as {
  onmessage: ((ev: MessageEvent<InMessage>) => void) | null
  postMessage(message: WorkerResponse | WorkerPartial | { type: 'ready' }): void
}

ctx.onmessage = async (ev: MessageEvent<InMessage>) => {
  const msg = ev.data
  if ('type' in msg) {
    try {
      await loadVerifier(msg.module)
    } catch {
      /* worker will self-compile on first task via loadVerifier() */
    }
    ctx.postMessage({ type: 'ready' })
    return
  }
  const { id, puzzleId, puzzleType, solutionBytes, puzzleBytes, victoryOnly } = msg
  const postPartial = (partial: VerifyPartial): void => {
    ctx.postMessage({ id, partial })
  }
  try {
    const result = await runVerification(solutionBytes, puzzleBytes, puzzleType, puzzleId, postPartial, victoryOnly)
    ctx.postMessage({ id, result })
  } catch (err) {
    ctx.postMessage({
      id,
      result: {
        puzzleId,
        puzzleType: puzzleType || null,
        passed: false,
        score: null,
        error: err instanceof Error ? err.message : String(err),
        analysis: null,
      },
    })
  }
}
