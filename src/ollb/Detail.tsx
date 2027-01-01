import { useCallback, useMemo, type ReactNode } from 'react'
import { Button } from '@astryxdesign/core/Button'
import { ArrowLeft } from 'lucide-react'
import { PuzzleWorkspace } from '../components/PuzzleWorkspace'
import { useLocalRecords, type PuzzleRecordsData } from '../state/usePuzzleRecords'
import type { UserSolutionRecord } from '../state/userSolutions'
import { usePuzzleView } from '../state/usePuzzleView'
import type { OmRecordDTO } from '../types'
import { chapter, puzzleType, type Puzzle, type Row } from './api'
import { replayHash } from './navigation'

interface Props {
  menu?: ReactNode
  puzzle: Puzzle
  records: Row[]
  loading: boolean
  onPlay: (hash: string) => void
  onPlayUserSolution: (record: UserSolutionRecord) => void
  playbackOpen: boolean
}

export default function Detail({ menu, puzzle, records, onPlay, onPlayUserSolution, playbackOpen, loading }: Props) {
  const tabs = usePuzzleView('ollb:view')
  const local = useLocalRecords(puzzle.id, records, !loading, puzzleType(puzzle), true)
  const shared = useMemo<PuzzleRecordsData>(() => ({
    records, recordsReady: !loading, loading, error: null, metrics: [], ...local,
  }), [records, loading, local])
  const playRecord = useCallback((row: OmRecordDTO) => {
    if (row.id) onPlay(replayHash(puzzle.id, row.id))
  }, [onPlay, puzzle.id])

  return (
    <PuzzleWorkspace
      ollb
      puzzleId={puzzle.id}
      title={puzzle.name}
      subtitle={chapter(puzzle)}
      puzzleType={puzzleType(puzzle)}
      actions={<>{menu}<Button variant="secondary" href="#/" label="Overview" size="sm" icon={<ArrowLeft size={14} />} /></>}
      shared={shared}
      tabs={tabs}
      onPlayRecord={playRecord}
      onPlayUserSolution={onPlayUserSolution}
      playbackOpen={playbackOpen}
    />
  )
}
