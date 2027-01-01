import { memo, useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { Button } from '@astryxdesign/core/Button'
import { EmptyState } from '@astryxdesign/core/EmptyState'
import { Spinner } from '@astryxdesign/core/Spinner'
import { ArrowLeft, RefreshCw } from 'lucide-react'
import { PageHeader } from '../components/PuzzleWorkspace'
import { puzzleHash } from '../lib/routes'
import { getRecent, type Puzzle } from './api'
import { followReplay, replayHash } from './navigation'
import { useRequest } from './useRequest'

function localTime(time: Date) {
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${time.getFullYear()}/${pad(time.getMonth() + 1)}/${pad(time.getDate())} ` +
    `${pad(time.getHours())}:${pad(time.getMinutes())}:${pad(time.getSeconds())}`
}

interface Props {
  menu?: ReactNode
  puzzles: Puzzle[]
  onPlay: (hash: string) => void
}

type Page = Awaited<ReturnType<typeof getRecent>>

const UploadRows = memo(function UploadRows({ rows, onPlay }: { rows: Page['rows']; onPlay: Props['onPlay'] }) {
  return rows.map(({ id, puzzle, fullFormattedScore, comment, time }) => (
    <tr key={id} className="records-table-row">
      <th className="records-table-td" scope="row">
        <a href={puzzleHash(puzzle.id)} title={puzzle.displayName}>
          <code>{puzzle.id}</code> <strong>{puzzle.displayName}</strong>
        </a>
      </th>
      <td className="records-table-td records-table-td-num">
        <a href={replayHash(puzzle.id, id)} onClick={e => followReplay(e, onPlay)}
          aria-label={`Play ${puzzle.displayName}, ${fullFormattedScore}, record #${id}`}>
          {fullFormattedScore}
        </a>
      </td>
      <td className="records-table-td ollb-comment">{comment}</td>
      <td className="records-table-td"><time dateTime={time.toISOString()}>{localTime(time)}</time></td>
    </tr>
  ))
})

export function RecentUploads({ menu, puzzles, onPlay }: Props) {
  const [previous, setPrevious] = useState<Page[]>([])
  const before = previous.at(-1)?.nextBefore
  const load = useCallback((signal: AbortSignal) => getRecent(puzzles, signal, before), [puzzles, before])
  const { data, error, retry } = useRequest(load)
  const end = useRef<HTMLElement>(null)
  useEffect(() => {
    if (!data?.nextBefore || !end.current) return
    const observer = new window.IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting && entry.target === end.current)) setPrevious([...previous, data])
    })
    observer.observe(end.current)
    return () => observer.disconnect()
  }, [data, previous])

  const pages = data?.rows.length ? [...previous, data] : previous
  function refresh() {
    setPrevious([])
    retry()
  }
  return (
    <section className="app-content ollb-content">
      <PageHeader title="Recent uploads" subtitle="Opus Magnum LLM Leaderboard" actions={<>
        {menu}
        <Button variant="secondary" size="sm" href="#/" label="Overview" icon={<ArrowLeft size={14} />} />
        <Button variant="secondary" size="sm" label="Refresh uploads" icon={<RefreshCw size={14} />}
          isIconOnly isDisabled={!before && !data && !error} onClick={refresh} />
      </>} />
      {pages.length ? (
        <section key="uploads" className="records-table-wrap ollb-recent" aria-label="Latest uploads on the frontier">
          <table className="records-table-table">
            <thead>
              <tr>
                <th className="records-table-th" scope="col">Puzzle</th>
                <th className="records-table-th" scope="col">Score</th>
                <th className="records-table-th" scope="col">Comment</th>
                <th className="records-table-th" scope="col">Published</th>
              </tr>
            </thead>
            <tbody>
              {pages.map(({ rows }) => <UploadRows key={rows[0].id} rows={rows} onPlay={onPlay} />)}
            </tbody>
          </table>
          {data?.nextBefore !== null && (
            <footer ref={end} aria-live="polite">
              {error ? <Button size="sm" label="Retry loading more" onClick={retry} />
                : <Spinner size="sm" aria-label="Loading more uploads" />}
            </footer>
          )}
        </section>
      ) : (
        <section className="app-lazy-wrap">
          {error ? <EmptyState title="Could not load uploads" description={error} actions={<Button label="Retry" onClick={retry} />} />
            : data ? <EmptyState title="No uploads on the frontier yet" />
            : <Spinner label="Loading recent uploads..." />}
        </section>
      )}
    </section>
  )
}
