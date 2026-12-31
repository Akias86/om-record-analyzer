import { memo, useCallback, useEffect, useMemo, useState } from 'react'
import {
  ResponsiveContainer,
  ScatterChart,
  Scatter,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
} from 'recharts'
import { Badge } from '@astryxdesign/core/Badge'
import { Banner } from '@astryxdesign/core/Banner'
import { Collapsible } from '@astryxdesign/core/Collapsible'
import { EmptyState } from '@astryxdesign/core/EmptyState'
import { HStack } from '@astryxdesign/core/HStack'
import { Spinner } from '@astryxdesign/core/Spinner'
import { Text } from '@astryxdesign/core/Text'
import { useMediaQuery } from '@astryxdesign/core/hooks'
import { ScatterChart as ScatterChartIcon } from 'lucide-react'
import { supportsScore } from '../lib/manifold'
import type { ParetoPoint, PointClass } from './pareto/constants'
import './ParetoChart.css'
import {
  MARGIN,
  CLASS_ORDER,
  CLASS_COLOR,
  CLASS_FRONTIER_COLOR,
  OLLB_CLASS_COLOR,
  FRONTIER_OPACITY,
  FRONTIER_RADIUS,
  NORMAL_OPACITY,
  NORMAL_RADIUS,
  USER_GREEN,
  USER_RED,
} from './pareto/constants'
import { formatTick } from './pareto/ticks'
import { makeDiamondShape, makePointShape } from './pareto/shapes'
import { ChartLegend, ChartLegendRow } from './pareto/ChartLegend'
import { CustomTooltip } from './pareto/CustomTooltip'
import { PointRecordsModal } from './pareto/PointRecordsModal'
import { ParetoOverlay } from './pareto/ParetoOverlay'
import { ResetZoomButton } from './pareto/ResetZoomButton'
import { ZoomHandler } from './pareto/ZoomHandler'
import { useParetoChartState } from './pareto/useParetoChartState'
import { ChartControls } from './pareto/ChartControls'
import { useChartControlsPanel } from './pareto/useChartControlsPanel'
import type { PuzzleRecordsData } from '../state/usePuzzleRecords'
import type { OmRecordDTO } from '../types'
import type { UserSolutionRecord } from '../state/userSolutions'

const OLLB_CLASSES: PointClass[] = ['trackless', 'normal']
const GreenCardMarker = makeDiamondShape(USER_GREEN)
const RedCardMarker = makeDiamondShape(USER_RED)

interface ParetoChartProps {
  puzzleId: string
  shared: PuzzleRecordsData
  onPlayRecord: (record: OmRecordDTO) => void
  onPlayUserSolution: (record: UserSolutionRecord) => void
  playbackOpen: boolean
  visible?: boolean
  ollb?: boolean
}

function ParetoChart({ puzzleId, shared, onPlayRecord, onPlayUserSolution, playbackOpen, visible = true, ollb = false }: ParetoChartProps) {
  const classes = ollb ? OLLB_CLASSES : CLASS_ORDER
  const colors = ollb ? OLLB_CLASS_COLOR : CLASS_COLOR
  const frontierColors = ollb ? OLLB_CLASS_COLOR : CLASS_FRONTIER_COLOR
  const s = useParetoChartState({ puzzleId, shared, ollb })
  const controls = useChartControlsPanel(s.puzzleUserRecords.length > 0, ollb)
  const narrow = useMediaQuery('(max-width: 767px)')
  const [summaryOpen, setSummaryOpen] = useState(false)
  const [selectedPoint, setSelectedPoint] = useState<{ x: number; y: number } | null>(null)
  const [chartKey, setChartKey] = useState(0)
  const [hoveredUserRecordId, setHoveredUserRecordId] = useState<string | null>(null)
  const hoveredUserIds = useMemo(
    () => (hoveredUserRecordId ? new Set([`user-${hoveredUserRecordId}`]) : null),
    [hoveredUserRecordId],
  )
  const playPoint = useCallback((p: ParetoPoint) => {
    if (p.isUser) {
      const record = shared.puzzleUserRecords.find((r) => r.id === p.userRecordId)
      if (record) onPlayUserSolution(record)
    } else {
      const record = p.recordIndex === undefined ? undefined : shared.records[p.recordIndex]
      if (record && (record.gif || record.solution)) onPlayRecord(record)
    }
  }, [shared.records, shared.puzzleUserRecords, onPlayRecord, onPlayUserSolution])
  const closeOverlays = useCallback(() => {
    setSelectedPoint(null)
    setChartKey((k) => k + 1)
  }, [])
  const selectedRecords = useMemo(
    () => (selectedPoint ? (s.pointMap.get(`${selectedPoint.x}|${selectedPoint.y}`) ?? []) : []),
    [selectedPoint, s.pointMap],
  )
  // A point selection belongs to one puzzle's data: drop it when the puzzle
  // changes or the selected coordinate disappears, else the modal unmounts
  // but the stale selection keeps the chart tooltip disabled.
  useEffect(() => { setSelectedPoint(null) }, [puzzleId])
  useEffect(() => {
    if (selectedPoint && selectedRecords.length === 0) setSelectedPoint(null)
  }, [selectedPoint, selectedRecords])
  const handleSelectPoint = useCallback(
    (p: ParetoPoint) => {
      const records = s.pointMap.get(`${p.x}|${p.y}`) ?? []
      if (records.length === 0) return
      const single = records.length === 1 ? records[0] : null
      if (single?.canPlay) {
        playPoint(single)
        return
      }
      setSelectedPoint({ x: p.x, y: p.y })
    },
    [s.pointMap, playPoint],
  )

  const ready = s.xMetric !== '' && s.yMetric !== ''

  const userSummaryHeader = (
    <HStack justify="between" vAlign="center" className="pareto-chart-user-summary-header">
      <Text type="label" size="sm">Your Solutions</Text>
      <Badge variant="neutral" label={s.puzzleUserRecords.length} />
    </HStack>
  )
  const userSummaryList = (
    <div className="pareto-chart-user-list">
      {s.puzzleUserRecords.map((r) => {
        const greenManifolds = s.availableManifolds.filter(
          (m) => supportsScore(m, r.score) && (s.userFrontierByManifold.get(m.id)?.has(r.id) ?? false),
        )
        const isGreen = s.manifold
          ? (s.userFrontierByManifold.get(s.manifold.id)?.has(r.id) ?? false)
          : greenManifolds.length > 0
        const CardMarker = isGreen ? GreenCardMarker : RedCardMarker
        const parts = r.fullScore.split(' ')
        return (
          <div
            key={r.id}
            className="pareto-chart-user-card"
            onMouseEnter={() => setHoveredUserRecordId(r.id)}
            onMouseLeave={() => setHoveredUserRecordId(null)}
          >
            <HStack gap={1.5} vAlign="center">
              <svg width={11} height={11} viewBox="-6 -6 12 12" aria-hidden="true" className="pareto-chart-user-diamond">
                <CardMarker cx={0} cy={0} />
              </svg>
              <button
                type="button"
                className="pareto-chart-user-name"
                title="Play local solution"
                onClick={() => onPlayUserSolution(r)}
              >
                {r.solutionName ?? '(unnamed)'}
              </button>
            </HStack>
            <span className="pareto-chart-user-score">{parts[0]}</span>
            {parts[1] && <span className="pareto-chart-user-score">{parts[1]}</span>}
            {greenManifolds.length > 0 && (
              <span className="pareto-chart-user-chips">
                {greenManifolds.map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    className={`pareto-chart-user-chip ${s.manifoldId === m.id ? 'active' : ''}`}
                    onClick={() => s.selectManifold(m.id)}
                  >
                    {m.label}
                  </button>
                ))}
              </span>
            )}
          </div>
        )
      })}
    </div>
  )

  // Stable element identity: player open/close and other unrelated renders
  // must not reconcile 600 scatter points. Hidden pane skips the subtree
  // entirely (recharts at 0×0 would warn on every update).
  const plot = useMemo(
    () =>
      ready && s.defaultDomain && visible ? (
            <ResponsiveContainer width="100%" height="100%">
              <ScatterChart key={chartKey} margin={MARGIN}>
                <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" />
                <XAxis
                  type="number"
                  dataKey="x"
                  domain={s.xDomain}
                  allowDataOverflow
                  scale={s.xScale}
                  ticks={s.xTicks}
                  tickFormatter={formatTick}
                  label={{ value: `${s.getLabel(s.xMetric)} →`, position: 'bottom', offset: 8, style: { fill: 'var(--text-h)', fontSize: 12, fontWeight: 600 } }}
                  tick={{ fill: 'var(--text)', fontSize: 11 }}
                />
                <YAxis
                  type="number"
                  dataKey="y"
                  domain={s.yDomain}
                  allowDataOverflow
                  scale={s.yScale}
                  ticks={s.yTicks}
                  tickFormatter={formatTick}
                  label={{ value: `${s.getLabel(s.yMetric)} →`, angle: -90, position: 'left', offset: 4, style: { fill: 'var(--text-h)', fontSize: 12, fontWeight: 600 } }}
                  tick={{ fill: 'var(--text)', fontSize: 11 }}
                />
                <ParetoOverlay paretoPoints={s.boundaryPoints} />
                {!narrow && <ChartLegend hasUserPoints={s.userPoints.length > 0} classes={classes} colors={colors} />}
                <ZoomHandler
                  onZoom={s.handleZoom}
                  onResetZoom={s.resetZoom}
                  xDomain={s.xDomain}
                  yDomain={s.yDomain}
                  defaultDomain={s.defaultDomain}
                  isZoomed={s.isZoomed}
                />
                {s.isZoomed && <ResetZoomButton onReset={s.resetZoom} />}
                {classes.flatMap((cls) => {
                  const fr = s.frontierByClass[cls]
                  return fr.length > 0
                    ? [<Scatter key={`f-${cls}`} name={`frontier-${cls}`} data={fr} isAnimationActive={false}
                        shape={makePointShape(FRONTIER_RADIUS, FRONTIER_OPACITY, frontierColors[cls], handleSelectPoint,
                          ollb ? 'var(--card-bg)' : undefined)} />]
                    : []
                })}
                {s.userRedPoints.length > 0 && (
                  <Scatter key="user-red" name="user-red" data={s.userRedPoints} shape={makeDiamondShape(USER_RED, handleSelectPoint, hoveredUserIds ?? undefined)} isAnimationActive={false} />
                )}
                {s.userGreenPoints.length > 0 && (
                  <Scatter key="user-green" name="user-green" data={s.userGreenPoints} shape={makeDiamondShape(USER_GREEN, handleSelectPoint, hoveredUserIds ?? undefined)} isAnimationActive={false} />
                )}
                {classes.flatMap((cls) => {
                  const nf = s.nonFrontierByClass[cls]
                  return nf.length > 0
                    ? [<Scatter key={`nf-${cls}`} name={`non-frontier-${cls}`} data={nf} isAnimationActive={false}
                        shape={makePointShape(NORMAL_RADIUS, ollb ? 0.6 : NORMAL_OPACITY, colors[cls], handleSelectPoint)} />]
                    : []
                })}
                <Tooltip
                  cursor={false}
                  isAnimationActive={false}
                  active={selectedPoint !== null ? false : undefined}
                  content={<CustomTooltip pointMap={s.pointMap} xLabel={s.getLabel(s.xMetric)} yLabel={s.getLabel(s.yMetric)} />}
                />
              </ScatterChart>
            </ResponsiveContainer>
      ) : null,
    [ready, s, visible, classes, colors, frontierColors, ollb, chartKey, narrow, handleSelectPoint, hoveredUserIds, selectedPoint],
  )

  // Early returns live after every hook: a loading -> ready transition must
  // not change the hook count (Rules of Hooks).
  if (s.loading) {
    return (
      <div className="pareto-chart-container pareto-chart-state-wrap">
        <Spinner size="lg" label="Loading records..." />
      </div>
    )
  }

  if (s.error) {
    return (
      <div className="pareto-chart-container">
        <div className="pareto-chart-banner-wrap">
          <Banner status="error" title="Failed to load records" description={s.error} />
        </div>
      </div>
    )
  }

  if (!shared.recordsReady) {
    return (
      <div className="pareto-chart-container pareto-chart-state-wrap">
        <Spinner size="lg" label="Loading records..." />
      </div>
    )
  }

  const emptyFrontier = ollb && !shared.records.length
  const filterHint = ollb
    ? 'Check the Trackless filter and axis scales in Chart settings.'
    : 'Try widening boolean filters or switching manifolds in Chart settings.'

  return (
    <div
      ref={controls.containerRef}
      className={`pareto-chart-container${controls.open ? ' is-controls-open' : ''}${controls.overlay ? ' is-controls-overlay' : ''}`}
    >
      <ChartControls state={s} panel={controls} ollb={ollb} />
      <div className="pareto-chart-body">
        <div className="pareto-chart-plot">
          {plot ?? (
            <div className="pareto-chart-placeholder">
              <EmptyState
                isCompact
                icon={<ScatterChartIcon size={32} strokeWidth={1.6} />}
                title={emptyFrontier ? 'No OLLB records yet' : ready ? 'No records match current filters' : 'Select X and Y metrics'}
                description={
                  emptyFrontier ? undefined : ready ? filterHint
                    : 'Choose an X axis and a Y axis in the Chart settings panel to plot the Pareto frontier.'
                }
              />
            </div>
          )}
        </div>
        {narrow && <ChartLegendRow hasUserPoints={s.userPoints.length > 0} classes={classes} colors={colors} />}
        {s.puzzleUserRecords.length > 0 && (
          narrow ? (
            <Collapsible
              isOpen={summaryOpen}
              onOpenChange={setSummaryOpen}
              chevronPosition="start"
              className="pareto-chart-user-summary pareto-chart-user-summary--narrow"
              trigger={userSummaryHeader}
            >
              {userSummaryList}
            </Collapsible>
          ) : (
            <div className="pareto-chart-user-summary">
              {userSummaryHeader}
              {userSummaryList}
            </div>
          )
        )}
      </div>
      {/* The player is a plain fixed overlay; a native-dialog modal would sit
          in the top layer above it. Hide (not clear) the selection while
          playing so closing the player restores the list for another pick. */}
      {selectedPoint && selectedRecords.length > 0 && !playbackOpen && (
        <PointRecordsModal
          x={selectedPoint.x}
          y={selectedPoint.y}
          records={selectedRecords}
          onClose={closeOverlays}
          onPlay={playPoint}
        />
      )}
    </div>
  )
}

export default memo(ParetoChart)
