import { memo, type ReactNode } from 'react'
import { Button } from '@astryxdesign/core/Button'
import { HStack, VStack } from '@astryxdesign/core/Layout'
import { Heading, Text } from '@astryxdesign/core/Text'
import { History } from 'lucide-react'
import { puzzleHash } from '../lib/routes'
import { PageHeader } from '../components/PuzzleWorkspace'
import { chapter, columns, scoreText, type OverviewPuzzle } from './api'
import { followReplay, replayHash } from './navigation'

interface Props {
  puzzles: OverviewPuzzle[]
  onPlay: (hash: string) => void
}

function ChapterTable({ puzzles, onPlay }: Props) {
  const production = puzzles[0].type === 'production'
  const categories = columns(production)
  const units = production ? 'G / C / I' : 'G / C / A'
  return (
    <section className="records-table-wrap ollb-grid" aria-label={production ? 'Production' : 'Normal and polymer'}>
      <table className="records-table-table">
        <thead>
          <tr>
            <th className="records-table-th" scope="col">
              <HStack gap={2} justify="between" vAlign="center">
                Puzzle
                <Text type="supporting" size="xsm">{units}</Text>
              </HStack>
            </th>
            {categories.map(name => <th key={name} className="records-table-th records-table-letter" scope="col">{name}</th>)}
          </tr>
        </thead>
        <tbody>
          {puzzles.map(p => (
            <tr className="records-table-row" key={p.id}>
              <th className="records-table-td" scope="row">
                <a href={puzzleHash(p.id)} aria-label={p.id + ' · ' + p.name} title={p.name}>
                  <code>{p.id}</code><strong>{p.name}</strong>
                </a>
              </th>
              {categories.map(name => {
                const winner = p.winners.get(name)
                const score = winner && scoreText(winner.score, production)
                return (
                  <td key={name} className="records-table-td records-table-td-num">
                    {winner && score ? (
                      <a href={replayHash(p.id, winner.id)} onClick={e => followReplay(e, onPlay)}
                        aria-label={`Play ${p.name}, ${name}, ${score}`} title={`${score} · Record #${winner.id}`}>
                        {winner.score.G}<i>g</i>/{winner.score.C}<i>c</i>/{production ? winner.score.I : winner.score.A}<i>{production ? 'i' : 'a'}</i>
                      </a>
                    ) : '—'}
                  </td>
                )
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  )
}

export const Overview = memo(function Overview({ puzzles, onPlay, menu }: Props & { menu?: ReactNode }) {
  const groups = Map.groupBy(puzzles, chapter)
  return (
    <section className="app-content ollb-content">
      <PageHeader title="Overview" subtitle="Opus Magnum LLM Leaderboard" actions={<>
        {menu}
        <Button variant="secondary" size="sm" label="Recent uploads" icon={<History size={14} />} href="#/recent" />
      </>} />
      <section className="app-workspace-body">
        <VStack gap={4} className="ollb-overview">
          {Array.from(groups, ([title, group]) => (
            <VStack key={title} gap={2}>
              <Heading level={3} accessibilityLevel={2}>{title}</Heading>
              {[false, true].map(production => {
                const rows = group.filter(p => (p.type === 'production') === production)
                return rows.length ? <ChapterTable key={String(production)} puzzles={rows} onPlay={onPlay} /> : null
              })}
            </VStack>
          ))}
        </VStack>
      </section>
    </section>
  )
})
