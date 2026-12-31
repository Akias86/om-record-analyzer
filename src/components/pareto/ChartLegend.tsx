import { usePlotArea } from 'recharts'
import { HStack } from '@astryxdesign/core/HStack'
import { Text } from '@astryxdesign/core/Text'
import {
  type PointClass,
  USER_GREEN,
  USER_RED,
} from './constants'

interface LegendItem {
  key: string
  color: string
  opacity: number
  shape: 'circle' | 'diamond'
  label: string
}

interface LegendProps {
  hasUserPoints: boolean
  classes: PointClass[]
  colors: Record<PointClass, string>
}

function legendItems({ hasUserPoints, classes, colors }: LegendProps): LegendItem[] {
  const items: LegendItem[] = classes.map((cls) => ({
    key: cls,
    color: colors[cls],
    opacity: 1,
    shape: 'circle',
    label: cls,
  }))
  if (hasUserPoints) {
    items.push({ key: 'user-green', color: USER_GREEN, opacity: 1, shape: 'diamond', label: 'Yours (frontier)' })
    items.push({ key: 'user-red', color: USER_RED, opacity: 1, shape: 'diamond', label: 'Yours (off frontier)' })
  }
  return items
}

/** Narrow-screen legend: an HTML row below the plot, so it never covers points. */
export function ChartLegendRow(props: LegendProps) {
  return (
    <HStack gap={2} wrap="nowrap" className="pareto-chart-legend-row">
      {legendItems(props).map((it) => (
        <HStack key={it.key} gap={1} vAlign="center">
          <svg width={10} height={10} viewBox="-6 -6 12 12" aria-hidden="true">
            {it.shape === 'diamond'
              ? <path d="M 0,-5 L 5,0 L 0,5 L -5,0 Z" fill={it.color} />
              : <circle cx={0} cy={0} r={4.5} fill={it.color} />}
          </svg>
          <Text type="supporting" size="xsm">{it.shape === 'circle' ? it.label.charAt(0).toUpperCase() + it.label.slice(1) : it.label}</Text>
        </HStack>
      ))}
    </HStack>
  )
}

export function ChartLegend(props: LegendProps) {
  const plotArea = usePlotArea()
  if (!plotArea) return null
  const items = legendItems(props)
  const padX = 10
  const padY = 7
  const rowH = 17
  const boxW = props.hasUserPoints ? 140 : 100
  const boxH = padY * 2 + items.length * rowH
  const x = plotArea.x + plotArea.width - boxW - 10
  const y = plotArea.y + 10
  return (
    <g style={{ pointerEvents: 'none' }}>
      <rect
        x={x}
        y={y}
        width={boxW}
        height={boxH}
        rx={6}
        fill="var(--surface-bg)"
        fillOpacity={0.94}
        stroke="var(--border)"
        strokeWidth={1}
      />
      {items.map((it, i) => {
        const marker = it.shape === 'diamond'
          ? <path d="M 5,-4.5 L 9.5,0 L 5,4.5 L 0.5,0 Z" fill={it.color} fillOpacity={it.opacity} stroke={it.color} strokeWidth={0.5} />
          : <circle cx={5} cy={0} r={4.5} fill={it.color} fillOpacity={it.opacity} stroke={it.color} strokeWidth={0.5} />
        return (
          <g key={it.key} transform={`translate(${x + padX}, ${y + padY + i * rowH + 9})`}>
            {marker}
            <text x={15} y={3.5} fill="var(--text-h)" fontSize={11.5} style={{ textTransform: it.shape === 'diamond' ? 'none' : 'capitalize', fontWeight: 500 }}>
              {it.label}
            </text>
          </g>
        )
      })}
    </g>
  )
}
