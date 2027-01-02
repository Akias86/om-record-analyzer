import { useCallback, useRef, useState } from 'react'
import { Banner } from '@astryxdesign/core/Banner'
import { Button } from '@astryxdesign/core/Button'
import { CheckboxInput } from '@astryxdesign/core/CheckboxInput'
import { Dialog, DialogHeader } from '@astryxdesign/core/Dialog'
import { HStack } from '@astryxdesign/core/HStack'
import { Spinner } from '@astryxdesign/core/Spinner'
import { Table, TableBody, TableCell, TableHeader, TableHeaderCell, TableRow } from '@astryxdesign/core/Table'
import { Text } from '@astryxdesign/core/Text'
import { TextInput } from '@astryxdesign/core/TextInput'
import { VStack } from '@astryxdesign/core/VStack'
import { useMediaQuery } from '@astryxdesign/core/hooks'
import { summarizeUserFrontierPuzzles } from '../lib/userFrontier'
import { LLM_BOARD, localSolutionName } from '../lib/labels'
import { useUserSolutions } from '../state/userSolutions'
import type { Puzzle } from './api'
import { replayHash } from './navigation'
import { commentError, submitFrontier, type SubmissionResult } from './submissions'
import { useRequest } from '../state/useRequest'

interface Props {
  puzzles: Puzzle[]
  onClose: () => void
  onSubmitted: () => void
}

function receipt(puzzleId: string, result?: SubmissionResult) {
  if (!result) return 'Pending'
  if ('id' in result) {
    const label = result.status === 'SUCCESS' ? 'Published' : 'Same score'
    return <Button size="sm" variant="ghost" target="_blank" label={`${label} #${result.id}`}
      href={replayHash(puzzleId, result.id)} />
  }
  if (result.status === 'NOTHING_BEATEN') return 'Beaten'
  const label = { FAILURE: 'Failed', NOT_SENT: 'Not sent', UNKNOWN: 'Unconfirmed' }[result.status]
  return <Text size="sm">{label} · {result.error}</Text>
}

export default function SubmissionDialog({ puzzles, onClose, onSubmitted }: Props) {
  const { records, refreshFrontierForPuzzle } = useUserSolutions()
  // Keep the reviewed files fixed even if another tab changes local storage.
  const [snapshot] = useState(() => ({ records, puzzles }))
  const check = useCallback(async (signal: AbortSignal) => {
    const ids = new Set(snapshot.records.map(r => r.puzzleId))
    const frontiers = await summarizeUserFrontierPuzzles(snapshot.records, ids, undefined, snapshot.puzzles, signal)
    const candidates = new Set<string>()
    if (!signal.aborted) {
      for (const [id, details] of frontiers) {
        refreshFrontierForPuzzle(id, details)
        for (const item of details) candidates.add(item.id)
      }
    }
    const rows = snapshot.records.filter(r => candidates.has(r.id))
      .sort((a, b) => a.puzzleId.localeCompare(b.puzzleId) || a.fullScore.localeCompare(b.fullScore))
    return { rows, frontiers, missing: ids.size - frontiers.size }
  }, [snapshot, refreshFrontierForPuzzle])
  const { data, error, retry } = useRequest(check)
  const [author, setAuthor] = useState('')
  const [comments, setComments] = useState(new Map<string, string>())
  const [excluded, setExcluded] = useState(new Set<string>())
  const [results, setResults] = useState<Map<string, SubmissionResult> | null>(null)
  const [sending, setSending] = useState(false)
  const started = useRef(false)
  const narrow = useMediaQuery('(max-width: 35rem)')
  const rows = data?.rows ?? []
  const selected = rows.filter(r => !excluded.has(r.id))
  const ready = selected.length > 0 && !!author.trim() && author.trim().length <= 128
    && selected.every(row => !commentError(comments.get(row.id) ?? ''))
  const receipts = results ? [...results.values()] : []
  const published = receipts.filter(r => r.status === 'SUCCESS').length
  const unknown = receipts.filter(r => r.status === 'UNKNOWN').length
  const close = () => { if (!sending) onClose() }

  async function send() {
    if (started.current || !ready || !data) return
    started.current = true
    setSending(true)
    const replies = new Map<string, SubmissionResult>()
    setResults(new Map())
    try {
      await submitFrontier(selected, author, comments, batch => {
        for (const [record, result] of batch) replies.set(record.id, result)
        setResults(new Map(replies))
      })
    } catch {
      for (const row of selected) {
        if (!replies.has(row.id)) replies.set(row.id, { status: 'UNKNOWN', error: 'Check Recent uploads before retrying.' })
      }
      setResults(new Map(replies))
    } finally {
      setSending(false)
    }
    // Accepted, matched and beaten scores cannot improve the published frontier.
    for (const [id, details] of data.frontiers) {
      const remaining = details.filter(item => {
        const result = replies.get(item.id)
        return !result || 'error' in result
      })
      if (remaining.length !== details.length) refreshFrontierForPuzzle(id, remaining)
    }
    if ([...replies.values()].some(r => r.status !== 'NOT_SENT' && r.status !== 'FAILURE')) onSubmitted()
  }

  const visible = results ? selected : rows
  return (
    <Dialog isOpen onOpenChange={close} purpose={sending ? 'required' : 'form'} width={740} maxHeight="90dvh">
      <DialogHeader title={results ? sending ? `Submitting to the ${LLM_BOARD}` : 'Submission results' : `Submit to the ${LLM_BOARD}`}
        onOpenChange={sending ? undefined : close} />
      <VStack gap={3} padding={4} minHeight={0} isScrollable>
        {!data && !error && <Spinner label="Checking the latest frontier…" />}
        {!results && (error || !!data?.missing) && (
          <Banner status="warning" title={error ?? `Could not check ${data?.missing} puzzles. Their solutions are excluded.`}
            endContent={<Button label="Retry" size="sm" onClick={retry} />} />
        )}
        {data && !data.missing && !rows.length && <Text>No local solutions improve the current frontier.</Text>}
        {!results && rows.length > 0 && <>
          <Text size="sm">Accepted files, embedded names and comments are public. Anyone can see author names on the weekly leaderboard. Choose a name you can share.</Text>
          <TextInput label="Author" size="sm" width="100%" isRequired value={author} onChange={setAuthor}
            status={author.trim().length > 128 ? { type: 'error', message: 'Maximum 128 characters.' } : undefined} />
        </>}
        {results && <Text weight="medium" aria-live="polite">{sending
          ? `${results.size} of ${selected.length} results received`
          : unknown ? `${published} confirmed published · ${unknown} unconfirmed`
            : `${published} of ${selected.length} published`}</Text>}
        {visible.length > 0 && (
          <VStack isScrollable minHeight="6rem" style={{ maxHeight: '44dvh' }}>
            <Table density="compact">
              <TableHeader>
                <TableRow>
                  {!results && <TableHeaderCell>
                    <CheckboxInput size="sm" label="Select all solutions" isLabelHidden
                      value={selected.length === rows.length || (selected.length ? 'indeterminate' : false)}
                      onChange={all => setExcluded(new Set(all ? [] : rows.map(r => r.id)))} />
                  </TableHeaderCell>}
                  <TableHeaderCell>Solution</TableHeaderCell>
                  {!narrow && <TableHeaderCell>Score</TableHeaderCell>}
                  {!results && !narrow && <TableHeaderCell>Comment (optional)</TableHeaderCell>}
                  {results && <TableHeaderCell>Result</TableHeaderCell>}
                </TableRow>
              </TableHeader>
              <TableBody>
                {visible.map(row => {
                  const selectedRow = !excluded.has(row.id)
                  const value = comments.get(row.id) ?? ''
                  const message = selectedRow && commentError(value)
                  const field = !results && (
                    <TextInput label={`Comment for ${row.puzzleId} ${row.fullScore}`} isLabelHidden size="sm"
                      placeholder={narrow ? 'Comment (optional)' : 'Add a comment'} width="100%"
                      value={value} isDisabled={!selectedRow}
                      onChange={text => setComments(prev => new Map(prev).set(row.id, text))}
                      status={message ? { type: 'error', message } : undefined} />
                  )
                  return (
                    <TableRow key={row.id}>
                      {!results && <TableCell>
                        <CheckboxInput size="sm" label={`Select ${row.puzzleId} ${row.fullScore}`} isLabelHidden
                          value={selectedRow} onChange={checked => {
                            const next = new Set(excluded)
                            if (checked) next.delete(row.id)
                            else next.add(row.id)
                            setExcluded(next)
                          }} />
                      </TableCell>}
                      <TableCell>
                        <Text weight="medium" size="sm" display="block">{row.puzzleId} · {localSolutionName(row)}</Text>
                        {narrow && <VStack gap={1}>
                          <Text type="code" size="xsm">{row.fullScore}</Text>
                          {field}
                        </VStack>}
                      </TableCell>
                      {!narrow && <TableCell><Text type="code" size="sm">{row.fullScore}</Text></TableCell>}
                      {!narrow && field && <TableCell>{field}</TableCell>}
                      {results && <TableCell>{receipt(row.puzzleId, results.get(row.id))}</TableCell>}
                    </TableRow>
                  )
                })}
              </TableBody>
            </Table>
          </VStack>
        )}
        <HStack justify="end" vAlign="center" gap={2} wrap="wrap">
          {!sending && <Button label={results || !rows.length ? 'Close' : 'Cancel'} onClick={close} />}
          {!results && rows.length > 0 && <Button variant="primary" isDisabled={!ready} onClick={send}
            label={`Submit ${selected.length} solution${selected.length === 1 ? '' : 's'}`} />}
          {sending && <Spinner label={`Waiting for the ${LLM_BOARD}…`} />}
        </HStack>
      </VStack>
    </Dialog>
  )
}
