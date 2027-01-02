import { lazy, Suspense, type ComponentProps, type ReactNode } from 'react'
import { Badge } from '@astryxdesign/core/Badge'
import { Heading } from '@astryxdesign/core/Heading'
import { HStack } from '@astryxdesign/core/HStack'
import { Spinner } from '@astryxdesign/core/Spinner'
import { TabList, Tab } from '@astryxdesign/core/TabList'
import { Text } from '@astryxdesign/core/Text'
import { VStack } from '@astryxdesign/core/VStack'
import { ScatterChart, Table2 } from 'lucide-react'
import type { usePuzzleView } from '../state/usePuzzleView'
import { PUZZLE_TYPE_LABELS } from '../types'
import RecordsTable from './records/RecordsTable'
import { ThemeModeSwitch } from './ThemeModeSwitch'

const ParetoChart = lazy(() => import('./ParetoChart'))

function puzzleTypeBadgeVariant(type: string) {
  if (type === 'PRODUCTION') return 'purple'
  if (type.startsWith('POLYMER')) return 'teal'
  if (type === 'NORMAL') return 'blue'
  return 'neutral'
}

interface HeaderProps {
  title: string
  subtitle?: string
  puzzleId?: string
  puzzleType?: string
  actions?: ReactNode
  children?: ReactNode
}

export function PageHeader({ title, subtitle, puzzleId, puzzleType, actions, children }: HeaderProps) {
  return (
    <header className="app-page-header">
      <section className="app-page-header-top">
        <VStack gap={0.5} className="app-title-stack">
          {/* Reserve the supporting line while puzzle metadata loads. */}
          <Text type="supporting" maxLines={1} aria-hidden={subtitle ? undefined : true}>
            {subtitle ?? '\u00A0'}
          </Text>
          <HStack gap={2} vAlign="center" wrap="wrap">
            <Heading level={1} className="app-page-title">{title}</Heading>
            {puzzleType && <Badge variant={puzzleTypeBadgeVariant(puzzleType)} label={PUZZLE_TYPE_LABELS[puzzleType] ?? puzzleType} />}
            {puzzleId && <Badge variant="neutral" label={puzzleId} />}
          </HStack>
        </VStack>
        <HStack gap={2} vAlign="center" className="app-header-actions">
          {actions}
          <ThemeModeSwitch />
        </HStack>
      </section>
      {children}
    </header>
  )
}

type WorkspaceProps = ComponentProps<typeof RecordsTable> & HeaderProps & {
  puzzleId: string
  playbackOpen: boolean
  tabs: ReturnType<typeof usePuzzleView>
}

export function PuzzleWorkspace({
  puzzleId, title, subtitle, puzzleType, actions, children, playbackOpen,
  tabs: { view, setView, chartMounted }, ...records
}: WorkspaceProps) {
  return (
    <section className={records.ollb ? 'app-content ollb-content' : 'app-content'}>
      <PageHeader title={title} subtitle={subtitle} puzzleId={puzzleId} puzzleType={puzzleType} actions={actions}>
        <nav className="app-view-tabs" aria-label="Puzzle views">
          <TabList value={view} onChange={setView} size="md" hasDivider>
            <Tab value="table" label="Records" icon={<Table2 size={15} />} />
            <Tab value="chart" label="Pareto chart" icon={<ScatterChart size={15} />} />
          </TabList>
        </nav>
      </PageHeader>
      {children}
      <section className="app-workspace-body">
        {/* Keep both views mounted once visited. Remounting 600 rows or points cost ~200ms per click. */}
        <section className="app-view-pane app-view-pane--table" hidden={view !== 'table'}>
          <RecordsTable {...records} />
        </section>
        {chartMounted && (
          <section className="app-view-pane" hidden={view !== 'chart'}>
            <Suspense fallback={<section className="app-lazy-wrap"><Spinner size="lg" label="Loading…" /></section>}>
              <ParetoChart {...records} puzzleId={puzzleId} playbackOpen={playbackOpen} visible={view === 'chart'} />
            </Suspense>
          </section>
        )}
      </section>
    </section>
  )
}
