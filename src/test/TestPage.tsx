import { useCallback, useEffect, useRef, useState, memo } from 'react'
import type { DragEvent } from 'react'
import { Badge } from '@astryxdesign/core/Badge'
import { Button } from '@astryxdesign/core/Button'
import { Card } from '@astryxdesign/core/Card'
import { Heading } from '@astryxdesign/core/Heading'
import { HStack } from '@astryxdesign/core/HStack'
import { ProgressBar } from '@astryxdesign/core/ProgressBar'
import { Spinner } from '@astryxdesign/core/Spinner'
import { Text } from '@astryxdesign/core/Text'
import { VStack } from '@astryxdesign/core/VStack'
import { ArrowLeft, FileArchive, FolderUp, Puzzle, ShieldCheck } from 'lucide-react'
import { parseSolutionMeta, parsePuzzleMeta, customPuzzleType, formatScoreParts, verifyBatch, verifyInPool } from '../lib/verify'
import type { BatchInput, ScoreParts, VerifyPartial, VerifySolutionResult } from '../lib/verify'
import type { PuzzleCatalog } from '../lib/verify/puzzle'
import { getPuzzleMap } from '../api/om'
import { COMMUNITY_BOARD, VALIDATOR, useLeaderboardTitle } from '../lib/labels'
import { ThemeModeSwitch } from '../components/ThemeModeSwitch'
import { SolutionDetailModal } from './SolutionDetailModal'
import './test.css'

type RowStatus = 'verifying' | 'done' | 'skipped'

interface Row {
  solutionName: string | null
  puzzleId: string | null
  puzzleName: string | null
  parts: ScoreParts | null
  status: RowStatus
  error?: string | null
  result: VerifySolutionResult | null
  partial: VerifyPartial | null
}

interface RowSelection {
  source: 'batch' | 'custom'
  index: number
}

interface LoadedPuzzle {
  id: string
  name: string | null
  puzzleType: string
  bytes: Uint8Array
}

const STATUS = {
  verifying: { label: 'Verifying', variant: 'info' },
  passed: { label: 'Passed', variant: 'success' },
  failed: { label: 'Failed', variant: 'error' },
} as const

// Only the row receiving a progress update changes identity.
const ResultTableRow = memo(function ResultTableRow({ row, index, source, onOpen }: RowSelection & {
  row: Row
  onOpen: (selection: RowSelection) => void
}) {
  const phase = row.status === 'done' ? (row.parts ? 'passed' : 'failed') : row.partial?.phase ?? 'verifying'
  const showDetails = phase === 'verifying' ? undefined : () => onOpen({ source, index })
  return (
    <tr
      className={`tp-row tp-row--${row.status} ${showDetails ? 'is-clickable' : ''}`}
      title={showDetails ? 'View details' : undefined}
      tabIndex={showDetails ? 0 : undefined}
      onClick={showDetails}
      onKeyDown={showDetails ? (event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault()
          showDetails()
        }
      } : undefined}
    >
      <td className="tp-cell-id">{row.puzzleId ?? ''}</td>
      <td className="tp-cell-name">{row.puzzleName ?? ''}</td>
      <td className="tp-cell-name">{row.solutionName ?? ''}</td>
      <td className={`tp-cell-score ${row.parts === null ? 'is-empty' : ''}`}>
        {row.status === 'verifying' ? (
          <Spinner size="sm" label="Verifying" />
        ) : row.parts ? (
          <>
            <div>{row.parts.victory}</div>
            {row.parts.infinity !== null && <div>{row.parts.infinity}</div>}
          </>
        ) : (
          (row.error ?? '')
        )}
      </td>
      <td className="tp-cell-status">
        <Badge {...STATUS[phase]} />
      </td>
    </tr>
  )
})

const BatchResults = memo(function BatchResults({ rows, total, source, onOpen }: {
  rows: Row[]
  total: number
  source: RowSelection['source']
  onOpen: (selection: RowSelection) => void
}) {
  let passed = 0
  let failed = 0
  const visibleRows = []
  for (const [index, row] of rows.entries()) {
    if (row.status === 'skipped') continue
    visibleRows.push(<ResultTableRow key={index} row={row} index={index} source={source} onOpen={onOpen} />)
    if (row.parts) passed++
    else if (row.status === 'done') failed++
  }

  return (
    <>
      <HStack className="tp-stats" gap={3}>
        <VStack className="tp-stat" gap={0.5} align="center">
          <Text className="tp-stat-num">{total}</Text>
          <Text className="tp-stat-label">Total</Text>
        </VStack>
        <VStack className="tp-stat tp-stat--ok" gap={0.5} align="center">
          <Text className="tp-stat-num">{passed}</Text>
          <Text className="tp-stat-label">Passed</Text>
        </VStack>
        <VStack className="tp-stat tp-stat--fail" gap={0.5} align="center">
          <Text className="tp-stat-num">{failed}</Text>
          <Text className="tp-stat-label">Failed</Text>
        </VStack>
      </HStack>
      {visibleRows.length > 0 && (
        <section className="tp-table-wrap">
          <table className="tp-batch">
            <thead>
              <tr>
                <th>Puzzle ID</th>
                <th>Puzzle name</th>
                <th>Save name</th>
                <th>Score</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>{visibleRows}</tbody>
          </table>
        </section>
      )}
    </>
  )
})

function puzzleIdRank(id: string | null): number {
  if (!id) return 9
  const c = id[0]
  if (c === 'P') return 0
  if (c === 'w') return 1
  if (c === 'c') return 2
  return 3
}

function comparePuzzleId(a: string | null, b: string | null): number {
  const ra = puzzleIdRank(a)
  const rb = puzzleIdRank(b)
  if (ra !== rb) return ra - rb
  if (!a || !b) return 0
  return a.localeCompare(b, undefined, { numeric: true })
}

async function readSolutions(files: File[], officialPuzzles?: PuzzleCatalog | null) {
  const parsed = await Promise.all(files.map(async (file) => {
    const bytes = new Uint8Array(await file.arrayBuffer())
    return { bytes, meta: parseSolutionMeta(bytes, officialPuzzles) }
  }))
  return parsed.sort((a, b) => comparePuzzleId(a.meta.puzzleId, b.meta.puzzleId))
}

export default function TestPage() {
  useLeaderboardTitle(COMMUNITY_BOARD, VALIDATOR)
  const [rows, setRows] = useState<Row[]>([])
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null)
  const [running, setRunning] = useState(false)
  const batchActive = useRef(false)
  const [batchError, setBatchError] = useState(false)
  const [isOver, setIsOver] = useState(false)
  const inputRef = useRef<HTMLInputElement>(null)

  const [puzzles, setPuzzles] = useState<LoadedPuzzle[]>([])
  const [customRows, setCustomRows] = useState<Row[]>([])
  const [customProgress, setCustomProgress] = useState<{ done: number; total: number } | null>(null)
  const [customRunning, setCustomRunning] = useState(false)
  const customActive = useRef(false)
  const [customError, setCustomError] = useState(false)
  const [puzzleError, setPuzzleError] = useState(false)
  const [isPuzzleOver, setIsPuzzleOver] = useState(false)
  const [isSolOver, setIsSolOver] = useState(false)
  const [selection, setSelection] = useState<RowSelection | null>(null)
  const detail = selection && (selection.source === 'batch' ? rows : customRows)[selection.index]
  const puzzleInputRef = useRef<HTMLInputElement>(null)
  const solInputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    const el = inputRef.current
    if (el) {
      el.setAttribute('webkitdirectory', '')
      el.setAttribute('directory', '')
    }
  }, [])

  const handleFiles = useCallback(async (fileList: FileList | File[]) => {
    const all = Array.from(fileList).filter((f) => {
      if (!f.name.endsWith('.solution')) return false
      const rel = f.webkitRelativePath
      if (rel && rel.split('/').length - 1 > 1) return false
      return true
    })
    if (all.length === 0 || batchActive.current) return

    batchActive.current = true
    setBatchError(false)
    setRows([])
    setSelection((prev) => prev?.source === 'batch' ? null : prev)
    setRunning(true)
    setProgress({ done: 0, total: all.length })

    try {
      const puzzleMap = await getPuzzleMap().catch(() => null)
      const parsed = await readSolutions(all, puzzleMap)

      const inputs: BatchInput[] = []
      const initial: Row[] = []
      for (const { bytes, meta } of parsed) {
        inputs.push({ bytes, puzzleId: meta.puzzleId })
        initial.push({
          solutionName: meta.solutionName,
          puzzleId: meta.puzzleId,
          puzzleName: meta.puzzleId ? puzzleMap?.get(meta.puzzleId)?.displayName ?? null : null,
          parts: null,
          status: meta.puzzleId ? 'verifying' : 'skipped',
          result: null,
          partial: null,
        })
      }
      setRows(initial)

      await verifyBatch(
        inputs,
        (index, result) => {
          const parts = result.passed && result.score
            ? formatScoreParts(result.score, result.puzzleType ?? undefined)
            : null
          const status: RowStatus = result.puzzleId === null ? 'skipped' : 'done'
          setRows((prev) => prev.map((r, i) => (i === index ? { ...r, parts, status, result } : r)))
        },
        (done, total) => setProgress({ done, total }),
        (index, partial) => {
          setRows((prev) => prev.map((r, i) => (i === index ? { ...r, partial } : r)))
        },
      )
    } catch {
      setBatchError(true)
    } finally {
      batchActive.current = false
      setRunning(false)
    }
  }, [])

  const onDrop = useCallback((e: DragEvent<HTMLDivElement>) => {
    e.preventDefault()
    setIsOver(false)
    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      void handleFiles(e.dataTransfer.files)
    }
  }, [handleFiles])

  const handlePuzzleFiles = useCallback(async (fileList: FileList | File[]) => {
    const files = Array.from(fileList).filter((f) => f.name.endsWith('.puzzle'))
    if (files.length === 0) return
    setPuzzleError(false)
    try {
      const puzzleMap = await getPuzzleMap().catch(() => null)
      const loaded = await Promise.all(
        files.map(async (file) => {
          const bytes = new Uint8Array(await file.arrayBuffer())
          const id = file.name.replace(/\.puzzle$/i, '')
          const meta = parsePuzzleMeta(bytes)
          const known = puzzleMap?.get(id)
          return { id, name: meta.name, puzzleType: customPuzzleType(meta, known?.id === id ? known.type : undefined), bytes }
        }),
      )
      setPuzzles((prev) => {
        const map = new Map(prev.map((p) => [p.id, p]))
        for (const p of loaded) map.set(p.id, p)
        return [...map.values()].sort((a, b) => comparePuzzleId(a.id, b.id))
      })
    } catch {
      setPuzzleError(true)
    }
  }, [])

  const handleSolutionFiles = useCallback(async (fileList: FileList | File[]) => {
    const files = Array.from(fileList).filter((f) => f.name.endsWith('.solution'))
    if (files.length === 0 || customActive.current) return

    const puzzleMap = new Map(puzzles.map((p) => [p.id, p]))
    if (puzzleMap.size === 0) return

    customActive.current = true
    setCustomError(false)
    setCustomRows([])
    setSelection((prev) => prev?.source === 'custom' ? null : prev)
    setCustomRunning(true)
    setCustomProgress({ done: 0, total: files.length })

    try {
      const parsed = await readSolutions(files)

      setCustomRows(
        parsed.map(({ meta }) => {
          const puzzle = meta.puzzleId ? puzzleMap.get(meta.puzzleId) : undefined
          return {
            puzzleId: meta.puzzleId,
            puzzleName: puzzle?.name ?? null,
            solutionName: meta.solutionName,
            parts: null,
            status: puzzle ? 'verifying' : 'skipped',
            error: puzzle
              ? null
              : meta.puzzleId
                ? `No puzzle imported for ID ${meta.puzzleId}`
                : 'Could not identify puzzle from solution file',
            result: null,
            partial: null,
          }
        }),
      )

      const total = parsed.length
      let done = 0
      const finish = (): void => {
        done++
        setCustomProgress({ done, total })
      }
      await Promise.all(
        parsed.map(async ({ bytes, meta }, i) => {
          const puzzle = meta.puzzleId ? puzzleMap.get(meta.puzzleId) : undefined
          if (!puzzle) {
            finish()
            return
          }
          const result = await verifyInPool(
            {
              puzzleId: puzzle.id,
              puzzleType: puzzle.puzzleType,
              solutionBytes: bytes,
              puzzleBytes: puzzle.bytes,
            },
            (partial) => {
              setCustomRows((prev) => prev.map((r, idx) => (idx === i ? { ...r, partial } : r)))
            },
          )
          const parts = result.passed && result.score ? formatScoreParts(result.score, result.puzzleType ?? undefined) : null
          setCustomRows((prev) =>
            prev.map((r, idx) =>
              idx === i
                ? { ...r, parts, status: 'done', error: result.passed ? null : result.error, result }
                : r,
            ),
          )
          finish()
        }),
      )
    } catch {
      setCustomError(true)
    } finally {
      customActive.current = false
      setCustomRunning(false)
    }
  }, [puzzles])

  const onPuzzleDrop = useCallback((e: DragEvent<HTMLDivElement>) => {
    e.preventDefault()
    setIsPuzzleOver(false)
    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      void handlePuzzleFiles(e.dataTransfer.files)
    }
  }, [handlePuzzleFiles])

  const onSolDrop = useCallback((e: DragEvent<HTMLDivElement>) => {
    e.preventDefault()
    setIsSolOver(false)
    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      void handleSolutionFiles(e.dataTransfer.files)
    }
  }, [handleSolutionFiles])

  const total = progress?.total ?? 0
  const doneCount = progress?.done ?? 0

  const cTotal = customProgress?.total ?? 0
  const cDoneCount = customProgress?.done ?? 0
  const solDisabled = puzzles.length === 0 || customRunning

  return (
    <div className="tp-page">
      <div className="tp">
        <header className="tp-header">
          <HStack gap={3} vAlign="center">
            <span className="tp-brand-mark" aria-hidden="true">
              <ShieldCheck size={20} />
            </span>
            <VStack gap={0.5}>
              <Heading level={1}>{VALIDATOR}</Heading>
              <Text type="supporting">
                Verify local .solution files against official or custom .puzzle definitions using the in-browser simulator.
              </Text>
            </VStack>
          </HStack>
          <HStack gap={2} vAlign="center" wrap="wrap">
            <ThemeModeSwitch />
            <Button
              variant="secondary"
              size="sm"
              href="#/"
              icon={<ArrowLeft size={14} />}
              label={COMMUNITY_BOARD}
            />
          </HStack>
        </header>

        <VStack gap={5}>
          <Card padding={5} elevation="low">
            <VStack gap={4}>
              <VStack gap={0.5}>
                <Heading level={2}>Official puzzles</Heading>
                <Text type="supporting">
                  Choose or drop a folder of .solution files to verify and score them all at once.
                </Text>
              </VStack>

              <div
                className={`tp-drop ${running ? 'is-disabled' : ''} ${isOver ? 'is-over' : ''}`}
                onDragOver={(e) => { if (!running) e.preventDefault() }}
                onDragEnter={() => { if (!running) setIsOver(true) }}
                onDragLeave={() => setIsOver(false)}
                onDrop={onDrop}
              >
                <input
                  ref={inputRef}
                  type="file"
                  accept=".solution"
                  className="tp-file"
                  multiple
                  onChange={(e) => { if (e.target.files) void handleFiles(e.target.files); e.target.value = '' }}
                />
                <Button type="button" label="Choose folder" icon={<FolderUp size={16} />}
                  isLoading={running} onClick={() => inputRef.current?.click()} />
                {running ? (
                  <div className="tp-progress-wrap">
                    <div className="tp-drop-main">Verifying… {doneCount}/{total}</div>
                    <ProgressBar
                      label="Batch verification progress"
                      isLabelHidden
                      value={doneCount}
                      max={Math.max(1, total)}
                      variant="accent"
                    />
                  </div>
                ) : <Text type="supporting">Or drop solution files here.</Text>}
              </div>
              {batchError && <Text as="p" role="alert">Could not finish verification. Check that the files are readable and try again.</Text>}

              {progress && <BatchResults rows={rows} total={total} source="batch" onOpen={setSelection} />}
            </VStack>
          </Card>

          <Card padding={5} elevation="low">
            <VStack gap={4}>
              <VStack gap={0.5}>
                <Heading level={2}>Custom puzzles</Heading>
                <Text type="supporting">
                  Import .puzzle files first, then their .solution files. Solutions are matched by the puzzle ID
                  embedded in each file — the .puzzle filename is its ID (e.g. <code>P007.puzzle</code>).
                </Text>
              </VStack>

              <div
                className={`tp-drop tp-drop--small ${isPuzzleOver ? 'is-over' : ''}`}
                onDragOver={(e) => e.preventDefault()}
                onDragEnter={() => setIsPuzzleOver(true)}
                onDragLeave={() => setIsPuzzleOver(false)}
                onDrop={onPuzzleDrop}
              >
                <input
                  ref={puzzleInputRef}
                  type="file"
                  accept=".puzzle"
                  className="tp-file"
                  multiple
                  onChange={(e) => { if (e.target.files) void handlePuzzleFiles(e.target.files); e.target.value = '' }}
                />
                <Button type="button" label="Choose puzzles" icon={<Puzzle size={16} />}
                  onClick={() => puzzleInputRef.current?.click()} />
                <Text type="supporting">Or drop puzzle files here.</Text>
              </div>
              {puzzleError && <Text as="p" role="alert">Could not read the puzzle files. Try selecting them again.</Text>}

              {puzzles.length > 0 && (
                <ul className="tp-puzzles">
                  {puzzles.map((p) => (
                    <li key={p.id} className="tp-puzzle">
                      <Badge variant="info" label={p.id} />
                      <span className="tp-puzzle-name">{p.name ?? '(unknown name)'}</span>
                    </li>
                  ))}
                </ul>
              )}

              <div
                className={`tp-drop tp-drop--small ${solDisabled ? 'is-disabled' : ''} ${isSolOver ? 'is-over' : ''}`}
                onDragOver={(e) => { if (!solDisabled) e.preventDefault() }}
                onDragEnter={() => { if (!solDisabled) setIsSolOver(true) }}
                onDragLeave={() => setIsSolOver(false)}
                onDrop={onSolDrop}
              >
                <input
                  ref={solInputRef}
                  type="file"
                  accept=".solution"
                  className="tp-file"
                  multiple
                  onChange={(e) => { if (e.target.files) void handleSolutionFiles(e.target.files); e.target.value = '' }}
                />
                <Button type="button" label="Choose solutions" icon={<FileArchive size={16} />}
                  isLoading={customRunning} isDisabled={puzzles.length === 0}
                  onClick={() => solInputRef.current?.click()} />
                {customRunning ? (
                  <div className="tp-progress-wrap">
                    <div className="tp-drop-main">Verifying… {cDoneCount}/{cTotal}</div>
                    <ProgressBar
                      label="Custom verification progress"
                      isLabelHidden
                      value={cDoneCount}
                      max={Math.max(1, cTotal)}
                      variant="accent"
                    />
                  </div>
                ) : <Text type="supporting">{solDisabled ? 'Import puzzle files first.' : 'Or drop solution files here.'}</Text>}
              </div>
              {customError && <Text as="p" role="alert">Could not finish custom verification. Check that the files are readable and try again.</Text>}

              {customProgress && <BatchResults rows={customRows} total={cTotal} source="custom" onOpen={setSelection} />}
            </VStack>
          </Card>
        </VStack>

        {detail && (
          <SolutionDetailModal
            result={detail.result}
            partial={detail.partial}
            puzzleId={detail.puzzleId}
            puzzleName={detail.puzzleName}
            solutionName={detail.solutionName}
            onClose={() => setSelection(null)}
          />
        )}
      </div>
    </div>
  )
}
