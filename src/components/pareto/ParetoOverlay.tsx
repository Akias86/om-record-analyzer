import { usePlotArea, useXAxisScale, useYAxisScale } from 'recharts'
import type { ParetoPoint } from './constants'

export function ParetoOverlay({ paretoPoints }: { paretoPoints: ParetoPoint[] }) {
  const plotArea = usePlotArea()
  const xScale = useXAxisScale()
  const yScale = useYAxisScale()

  if (!plotArea || !xScale || !yScale || paretoPoints.length === 0) return null

  const plotTop = plotArea.y
  const plotBottom = plotArea.y + plotArea.height
  const plotLeft = plotArea.x
  const plotRight = plotArea.x + plotArea.width

  // computeParetoFrontier already returns the boundary in ascending X order.
  let x = xScale(paretoPoints[0].x)
  let steps = `${x},${plotTop}`
  for (let i = 0; i < paretoPoints.length; i++) {
    const y = yScale(paretoPoints[i].y)
    steps += ` L${x},${y}`
    x = i + 1 < paretoPoints.length ? xScale(paretoPoints[i + 1].x) : plotRight
    steps += ` L${x},${y}`
  }
  const stepD = `M${steps}`
  const shadeD = `M${plotLeft},${plotTop} L${steps} L${plotRight},${plotBottom} L${plotLeft},${plotBottom} Z`

  return (
    <g style={{ pointerEvents: 'none' }}>
      <defs>
        <clipPath id="pareto-plot-clip">
          <rect x={plotArea.x} y={plotArea.y} width={plotArea.width} height={plotArea.height} />
        </clipPath>
      </defs>
      <g clipPath="url(#pareto-plot-clip)">
        <path d={shadeD} fill="var(--accent)" fillOpacity={0.12} stroke="none" />
        <path d={stepD} fill="none" stroke="var(--accent)" strokeWidth={2} strokeLinejoin="round" />
      </g>
    </g>
  )
}
