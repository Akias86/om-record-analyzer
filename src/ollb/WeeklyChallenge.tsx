import { useCallback, useState, type ReactNode } from 'react'
import { Button } from '@astryxdesign/core/Button'
import { EmptyState } from '@astryxdesign/core/EmptyState'
import { useMediaQuery } from '@astryxdesign/core/hooks'
import { HStack, VStack } from '@astryxdesign/core/Layout'
import { Link } from '@astryxdesign/core/Link'
import { Popover } from '@astryxdesign/core/Popover'
import { SegmentedControl, SegmentedControlItem } from '@astryxdesign/core/SegmentedControl'
import { Spinner } from '@astryxdesign/core/Spinner'
import { Switch } from '@astryxdesign/core/Switch'
import { Heading, Text } from '@astryxdesign/core/Text'
import { Info, RefreshCw } from 'lucide-react'
import { PageHeader } from '../components/PuzzleWorkspace'
import { puzzleHash } from '../lib/routes'
import { LLM_BOARD, llmPages } from '../lib/labels'
import { getWeeklyChallenge, type Puzzle } from './api'
import { followReplay, replayHash } from './navigation'
import { useRequest } from '../state/useRequest'

const labels = { G: 'Cost', C: 'Cycles', A: 'Area', I: 'Instructions' }
const localTime = new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeStyle: 'short' })
type Challenge = NonNullable<Awaited<ReturnType<typeof getWeeklyChallenge>>>

interface Props {
  menu?: ReactNode
  puzzles: Puzzle[]
  onPlay: (hash: string) => void
}

function Standings({ challenge, showAuthor, onPlay }: {
  challenge: Challenge; showAuthor: boolean; onPlay: Props['onPlay']
}) {
  const { puzzle, start, end, order, metrics, round, randomness, rows } = challenge
  const compact = useMediaQuery('(max-width: 36rem)')
  return (
    <>
      <VStack gap={1}>
        <HStack justify="between" vAlign="center" gap={2}>
          <Heading level={3} accessibilityLevel={2}>
            <Link href={puzzleHash(puzzle.id)} type="inherit">{puzzle.id} · {puzzle.name}</Link>
          </Heading>
          <Popover label="Challenge draw" alignment="end" width="min(22rem, 90vw)" content={
            <VStack gap={2}>
              <Text weight="semibold">drand round {round}</Text>
              <Text type="code" size="sm" wordBreak="break-all">{randomness}</Text>
            </VStack>
          }>
            <Button variant="ghost" size="sm" label="Draw details" icon={<Info size={14} />} isIconOnly={compact} />
          </Popover>
        </HStack>
        <HStack gap={1} vAlign="center" justify="between" wrap="wrap">
          <Text size="sm">
            <strong>{order}</strong> · {order.startsWith('T') && 'Trackless only · '}
            {metrics.map(key => labels[key]).join(' → ')}
          </Text>
          <Text type="supporting" hasTabularNumbers>
            <time dateTime={start.toISOString()}>{localTime.format(start)}</time>
            {' – '}
            <time dateTime={end.toISOString()}>{localTime.format(end)}</time> (local time)
          </Text>
        </HStack>
      </VStack>
      {rows.length ? (
        <section className="records-table-wrap ollb-weekly" aria-label="Weekly rankings" tabIndex={0}>
          <table className="records-table-table">
            <caption className="ollb-caption">{puzzle.name} · {order} · {rows.length} ranked {rows.length === 1 ? 'solution' : 'solutions'}</caption>
            <thead>
              <tr>
                <th className="records-table-th" scope="col">Rank</th>
                <th className="records-table-th" scope="col">Score</th>
                {showAuthor && <th className="records-table-th" scope="col">Author</th>}
                {metrics.map(key => <th key={key} className="records-table-th ollb-metric" scope="col">{labels[key]}</th>)}
              </tr>
            </thead>
            <tbody>
              {rows.map(({ rank, id, score, fullFormattedScore, author }) => (
                <tr key={id} className="records-table-row">
                  <th className="records-table-td" scope="row">{rank}</th>
                  <td className="records-table-td records-table-td-num">
                    <a href={replayHash(puzzle.id, id)} onClick={e => followReplay(e, onPlay)}
                      aria-label={`Play ${puzzle.name}, ${fullFormattedScore}, record #${id}`}>
                      {fullFormattedScore}
                    </a>
                  </td>
                  {showAuthor && <td className="records-table-td ollb-author"><bdi>{author}</bdi></td>}
                  {metrics.map(key => (
                    <td key={key} className="records-table-td records-table-td-num ollb-metric">{score[key]}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      ) : (
        <section className="app-lazy-wrap"><EmptyState title="No qualifying solutions" /></section>
      )}
    </>
  )
}

export function WeeklyChallenge({ menu, puzzles, onPlay }: Props) {
  const [week, setWeek] = useState<'current' | 'previous'>('current')
  const [showAuthor, setShowAuthor] = useState(false)
  const load = useCallback((signal: AbortSignal) => getWeeklyChallenge(puzzles, signal, week, showAuthor),
    [puzzles, week, showAuthor])
  const { data, error, retry } = useRequest(load)
  return (
    <section className="app-content ollb-content">
      <PageHeader title={llmPages.weekly} subtitle={LLM_BOARD} actions={<>
        {menu}
        <Button variant="secondary" size="sm" label="Refresh challenge" icon={<RefreshCw size={14} />}
          isIconOnly isDisabled={data === undefined && !error} onClick={retry} />
      </>}>
        <HStack gap={3} vAlign="center" wrap="wrap">
          <SegmentedControl label="Challenge week" value={week} size="sm"
            onChange={value => setWeek(value === 'previous' ? 'previous' : 'current')}>
            <SegmentedControlItem value="current" label="This week" />
            <SegmentedControlItem value="previous" label="Last week" />
          </SegmentedControl>
          <Switch size="sm" label="Show authors" value={showAuthor} onChange={setShowAuthor} />
        </HStack>
      </PageHeader>
      {data ? <Standings challenge={data} showAuthor={showAuthor} onPlay={onPlay} /> : (
        <section className="app-lazy-wrap">
          {error ? <EmptyState title="Could not load weekly challenge" description={error}
            actions={<Button label="Retry" onClick={retry} />} />
            : data === null ? <EmptyState title="No challenge last week" />
            : <Spinner label="Loading weekly challenge…" />}
        </section>
      )}
    </section>
  )
}
