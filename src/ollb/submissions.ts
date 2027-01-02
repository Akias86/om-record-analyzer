import { readUserSolutionFile, sha256, type UserSolutionRecord } from '../lib/userSolutionFiles'
import { parseSolutionMeta } from '../lib/verify/solution-parse'

export type SubmissionResult =
  | { status: 'SUCCESS' | 'ALREADY_PRESENT'; id: number }
  | { status: 'NOTHING_BEATEN' }
  | { status: 'FAILURE' | 'UNKNOWN' | 'NOT_SENT'; error: string }

const MAX_BODY = 4 * 1024 * 1024
const MAX_FILES = 200

export function commentError(comment: string) {
  if (comment.length > 2048) return 'Maximum 2,048 characters.'
  if (comment.includes('\0') || !comment.isWellFormed()) return 'Invalid comment.'
}

async function original(record: UserSolutionRecord): Promise<Blob | string> {
  const data = record.solutionKey && await readUserSolutionFile(record.solutionKey).catch(() => null)
  if (!data) return 'Original file unavailable. Import it again.'
  if (data.byteLength > 128 * 1024) return 'File exceeds 128 KiB.'
  const bytes = new Uint8Array(data)
  if (bytes.length < 5 || new DataView(data).getUint32(0, true) !== 7 ||
      bytes[4] !== record.puzzleId.length || parseSolutionMeta(bytes).puzzleId !== record.puzzleId)
    return 'Original file does not match this puzzle.'
  if (record.hash !== undefined && await sha256(bytes) !== record.hash) return 'Original file could not be verified. Import it again.'
  return new Blob([data], { type: 'application/octet-stream' })
}

function receipt({ status, id, error }: { status: string; id: number; error: string }): SubmissionResult {
  if ((status === 'SUCCESS' || status === 'ALREADY_PRESENT') && Number.isSafeInteger(id) && id > 0) return { status, id }
  if (status === 'NOTHING_BEATEN') return { status }
  if (status === 'FAILURE' && typeof error === 'string' && error) return { status, error }
  throw new Error('Invalid submission result')
}

async function submit(body: FormData, count: number): Promise<SubmissionResult[] | SubmissionResult> {
  try {
    const response = await fetch('/api/ollb/submissions', {
      method: 'POST', body, headers: { 'X-OLLB-Submit': '1' },
      mode: 'same-origin', credentials: 'omit', redirect: 'error',
    })
    if (response.status >= 400 && response.status < 500) {
      const error = response.status === 429 ? 'Submission limit reached. Try again later.'
        : `Batch rejected (HTTP ${response.status}).`
      return { status: 'NOT_SENT', error }
    }
    if (response.status === 200) {
      const { results } = await response.json()
      if (Array.isArray(results) && results.length === count) return results.map(receipt)
    }
  } catch { /* The server may have received the batch. */ }
  return { status: 'UNKNOWN', error: 'No reliable receipt. Check Recent uploads before retrying.' }
}

type Batch = [UserSolutionRecord, SubmissionResult][]

export async function submitFrontier(
  records: UserSolutionRecord[], author: string, comments: ReadonlyMap<string, string>,
  onBatch: (batch: Batch) => void,
): Promise<void> {
  author = author.trim().replace(/\r\n?|\n/g, '\r\n')
  if (!author || author.length > 128 || author.includes('\0') || !author.isWellFormed()) {
    if (records.length) onBatch(records.map(record => [record, { status: 'NOT_SENT', error: 'Invalid author.' }]))
    return
  }
  // Reserve room for all three part headers, boundaries and the closing delimiter.
  const overhead = 1024 + new Blob([author]).size
  let index = 0
  while (index < records.length) {
    const body = new FormData()
    const local: (SubmissionResult | null)[] = []
    let size = 0, count = 0
    while (count < MAX_FILES && index + local.length < records.length) {
      const record = records[index + local.length]
      const comment = (comments.get(record.id) ?? '').replace(/\r\n?|\n/g, '\r\n')
      const file = commentError(comment) ?? await original(record)
      if (typeof file === 'string') {
        local.push({ status: 'NOT_SENT', error: file })
        continue
      }
      const bytes = file.size + overhead + new Blob([comment]).size
      if (size + bytes > MAX_BODY) break
      size += bytes
      body.append(`solution[${count}]`, file, 'upload.solution')
      body.append(`author[${count}]`, author)
      if (comment) body.append(`comment[${count}]`, comment)
      count++
      local.push(null)
    }
    const results = count ? await submit(body, count) : []
    const batch: Batch = []
    let sent = 0
    for (const skipped of local) {
      batch.push([records[index++], skipped ?? (Array.isArray(results) ? results[sent++] : results)])
    }
    if (!Array.isArray(results)) {
      while (index < records.length) {
        batch.push([records[index++], { status: 'NOT_SENT', error: 'Stopped after a batch error.' }])
      }
    }
    onBatch(batch)
  }
}
