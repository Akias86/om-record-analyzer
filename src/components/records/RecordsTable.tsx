import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  useReactTable,
  getCoreRowModel,
  getSortedRowModel,
} from '@tanstack/react-table'
import type { ColumnDef, SortingFn, SortingState } from '@tanstack/react-table'
import { Badge } from '@astryxdesign/core/Badge'
import { Banner } from '@astryxdesign/core/Banner'
import { SegmentedControl, SegmentedControlItem } from '@astryxdesign/core/SegmentedControl'
import { Spinner } from '@astryxdesign/core/Spinner'
import { Text } from '@astryxdesign/core/Text'
import { Token } from '@astryxdesign/core/Token'
import { Settings2 } from 'lucide-react'
import { METRIC_LABELS } from '../../types'
import type { BoolScoreKey, OmRecordDTO, OmScoreDTO } from '../../types'
import { formatAreaINF, formatLevelValue, formatScoreNumber, getMetricValue, isInfinityScoreKey } from '../../lib/metrics'
import { FLAG_ORDER, FLAG_STATE_KEYS, activeFlagSorting, nextFlagState, parseFlags } from './flags'
import type { Flags, FlagState } from './flags'
import { getRecordsTableLayout } from './layout'
import { useRecordsNameWidth } from './useRecordsNameWidth'
import { loadSetting, saveSetting } from '../../lib/settings'
import { compareMetric } from '../../lib/manifold'
import { evaluateCategoryHolders, parseCategoryCached } from '../../lib/customCategories'
import type { CustomCategoryBadge } from '../../lib/customCategories'
import { useCustomCategories } from '../../state/useCustomCategories'
import { CLASS_COLOR, OLLB_CLASS_COLOR, USER_GREEN, USER_RED } from '../pareto/constants'
import { makeDiamondShape } from '../pareto/shapes'
import type { PuzzleRecordsData } from '../../state/usePuzzleRecords'
import type { UserSolutionRecord } from '../../state/userSolutions'
import CategoryManager from './CategoryManager'
import './RecordsTable.css'

const GreenUserMarker = makeDiamondShape(USER_GREEN)
const RedUserMarker = makeDiamondShape(USER_RED)

type TableMode = 'v' | 'inf'
type ChainMap = Record<string, string[]>

// Default sort chains per mode: leftmost = primary key, all numeric
// ascending ("smaller is better", including rate which counts cycles per
// output). @∞ uses the infinity-family metrics in place of their victory
// counterparts; R sits where C does in the victory chain.
const MODE_CHAINS: ChainMap = {
  v: ['cost', 'cycles', 'area', 'instructions', 'height', 'width', 'boundingHex'],
  inf: ['cost', 'rate', 'areaINF', 'instructions', 'heightINF', 'widthINF', 'boundingHexINF'],
}

const OLLB_CHAINS: ChainMap = {
  normal: ['cost', 'cycles', 'area', 'instructions'],
  production: ['cost', 'cycles', 'instructions', 'area'],
}
const OLLB_FLAGS = ['trackless'] as const

// Single-letter header notation, matching the letters used in zlbb score
// strings (40g/143c/12a/6i/...); @∞ metrics carry a superscript ∞.
const METRIC_LETTERS: Record<string, { letter: string; inf?: boolean }> = {
  cost: { letter: 'G' },
  cycles: { letter: 'C' },
  area: { letter: 'A' },
  instructions: { letter: 'I' },
  height: { letter: 'H' },
  width: { letter: 'W' },
  boundingHex: { letter: 'B' },
  rate: { letter: 'R' },
  areaINF: { letter: 'A', inf: true },
  heightINF: { letter: 'H', inf: true },
  widthINF: { letter: 'W', inf: true },
  boundingHexINF: { letter: 'B', inf: true },
}

// O defaults to false first. T and L default off, then cycle through true
// first, false first, and off. Only flag columns react to sort clicks.
const FLAG_GLYPHS: Record<Exclude<FlagState, null>, string> = { asc: '▴', desc: '▾' }
const FLAG_LABELS: Record<BoolScoreKey, string> = { overlap: 'Overlap', trackless: 'Trackless', looping: 'Looping' }
const FLAG_TITLES: Record<BoolScoreKey, string> = {
  overlap: 'Overlap — click to cycle sort: ▴ false first / ▾ true first / − off',
  trackless: 'Trackless — click to cycle sort: − off / ▾ true first / ▴ false first',
  looping: 'Looping — click to cycle sort: − off / ▾ true first / ▴ false first',
}

interface TableRow {
  key: string
  isUser: boolean
  name: string | null
  green: boolean | null
  score: OmScoreDTO | null
  smart: string | null
  full: string | null
  categories: string | null
  customCategories: CustomCategoryBadge[]
  record: OmRecordDTO | null
  userRecord: UserSolutionRecord | null
}

function loadChainMap(prefix: string, defaults: ChainMap): ChainMap {
  try {
    const saved = localStorage.getItem(prefix + 'chain')
    if (saved) {
      const parsed = JSON.parse(saved) as ChainMap
      if (Object.entries(defaults).every(([mode, keys]) =>
        Array.isArray(parsed[mode]) && parsed[mode].length === keys.length &&
        keys.every((key) => parsed[mode].includes(key))
      )) return parsed
    }
  } catch { }
  return defaults
}

interface RecordsTableProps {
  ollb?: boolean
  shared: PuzzleRecordsData
  onPlayRecord: (record: OmRecordDTO) => void
  onPlayUserSolution: (record: UserSolutionRecord) => void
}

// @∞ metrics show the raw value plus the apostrophe-level suffix, not the
// graded numeric value used for charts. Every metric shows its full number,
// never an SI abbreviation (1728679, not 1.7M).
function metricCellText(score: OmScoreDTO | null, key: string): string {
  if (score === null) return '–'
  if (key === 'areaINF') return formatAreaINF(score) ?? '–'
  if (isInfinityScoreKey(key)) return formatLevelValue(score[key]) ?? '–'
  const v = getMetricValue(score, key)
  return v === null ? '–' : formatScoreNumber(v)
}

function RecordsGrid({ shared, onPlayRecord, onPlayUserSolution, ollb = false }: RecordsTableProps) {
  const prefix = ollb ? 'ollb-table:' : 'om-table:'
  const defaults = ollb ? OLLB_CHAINS : MODE_CHAINS
  const flagOrder = ollb ? OLLB_FLAGS : FLAG_ORDER
  const flagColors = ollb ? OLLB_CLASS_COLOR : CLASS_COLOR
  const [mode, setMode] = useState<TableMode>(() => !ollb && loadSetting(prefix + 'mode', 'v') === 'inf' ? 'inf' : 'v')
  const chainKey = ollb ? (shared.puzzleType === 'PRODUCTION' ? 'production' : 'normal') : mode
  const [chains, setChains] = useState(() => loadChainMap(prefix, defaults))
  const [flags, setFlags] = useState<Flags>(() => {
    const saved = parseFlags(loadSetting(prefix + 'flags', ''))
    return ollb ? { o: null, t: saved.t, l: null } : saved
  })
  // Written directly in onDragStart so dropOn sees the key even when the
  // drop arrives in the same tick (before a re-render could propagate it).
  const dragKeyRef = useRef<string | null>(null)
  const [dragOverKey, setDragOverKey] = useState<string | null>(null)
  const customState = useCustomCategories(!ollb)
  // Non-null while the custom category manager popover is open; carries the
  // fixed-position anchor computed from the gear button's rect.
  const [managerPos, setManagerPos] = useState<{ top: number; right: number } | null>(null)
  const gearRef = useRef<HTMLButtonElement | null>(null)

  const chain = chains[chainKey]
  const metrics = defaults[chainKey]

  // @∞ requires sustained steady-state production, not the stricter Looping
  // condition. A non-Looping score with a rate still belongs here.
  const steadyStateOnly = mode === 'inf'

  // Metrics with no value anywhere on this puzzle's leaderboard are hidden.
  const availableKeys = useMemo(() => {
    if (ollb && shared.puzzleUserRecords.length) return new Set(metrics)
    const keys = new Set<string>()
    for (const key of metrics) {
      if (shared.records.some((r) =>
        r.score !== null && (!steadyStateOnly || r.score.rate != null) && getMetricValue(r.score, key) !== null)) {
        keys.add(key)
      }
    }
    return keys
  }, [shared.records, shared.puzzleUserRecords.length, metrics, steadyStateOnly, ollb])

  const visibleChain = useMemo(() => chain.filter((k) => availableKeys.has(k)), [chain, availableKeys])

  // User solutions marked green when on the frontier of ANY manifold in the
  // current mode's family (VICTORY_* for @V, INFINITY_* for @∞).
  const userGreen = useMemo(() => {
    const prefix = mode === 'v' ? 'VICTORY_' : 'INFINITY_'
    const set = new Set<string>()
    for (const [mid, ids] of shared.userFrontierByManifold) {
      if (mid.startsWith(prefix)) for (const id of ids) set.add(id)
    }
    return set
  }, [shared.userFrontierByManifold, mode])

  // Custom category holders are evaluated over the same domain the green/red
  // frontier uses — every leaderboard record plus every user solution for this
  // puzzle — independent of the table's mode filter. Keys mirror the row keys
  // below so badges can be attached while building rows.
  const customHolders = useMemo(() => {
    const byRow = new Map<string, CustomCategoryBadge[]>()
    const type = shared.puzzleType
    if (type === null || customState.categories.length === 0) return byRow
    const scores: OmScoreDTO[] = []
    const keys: string[] = []
    shared.records.forEach((r, i) => {
      if (r.score === null) return
      scores.push(r.score)
      keys.push(r.id ?? `lb-${i}`)
    })
    const leaderboardScoreCount = scores.length
    for (const r of shared.puzzleUserRecords) {
      scores.push(r.score)
      keys.push(`user-${r.id}`)
    }
    for (const def of customState.categories) {
      if (!def.enabled) continue
      const parsed = parseCategoryCached(def.expression)
      if (!parsed.ok) continue
      const holders = evaluateCategoryHolders(parsed.category, type, scores, leaderboardScoreCount)
      const badge: CustomCategoryBadge = { id: def.id, name: def.name, expression: def.expression }
      for (const idx of holders) {
        const key = keys[idx]
        const list = byRow.get(key)
        if (list) list.push(badge)
        else byRow.set(key, [badge])
      }
    }
    return byRow
  }, [shared.records, shared.puzzleUserRecords, shared.puzzleType, customState.categories])

  const rows = useMemo<TableRow[]>(() => {
    const out: TableRow[] = []
    shared.records.forEach((r, i) => {
      if (r.score === null) return
      if (steadyStateOnly && r.score.rate == null) return
      const key = r.id ?? `lb-${i}`
      out.push({
        key,
        isUser: false,
        name: null,
        green: null,
        score: r.score,
        smart: r.smartFormattedScore,
        full: r.fullFormattedScore,
        categories: r.smartFormattedCategories,
        customCategories: customHolders.get(key) ?? [],
        record: r,
        userRecord: null,
      })
    })
    for (const r of shared.puzzleUserRecords) {
      if (steadyStateOnly && r.score.rate == null) continue
      const key = `user-${r.id}`
      out.push({
        key,
        isUser: true,
        name: r.solutionName ?? '(unnamed)',
        green: userGreen.has(r.id),
        score: r.score,
        smart: null,
        full: r.fullScore,
        categories: null,
        customCategories: customHolders.get(key) ?? [],
        record: null,
        userRecord: r,
      })
    }
    return out
  }, [shared.records, shared.puzzleUserRecords, userGreen, steadyStateOnly, customHolders])

  const leaderboardCount = useMemo(() => rows.filter((r) => !r.isUser).length, [rows])
  const userCount = useMemo(
    () => (steadyStateOnly
      ? shared.puzzleUserRecords.filter((r) => r.score.rate != null)
      : shared.puzzleUserRecords).length,
    [shared.puzzleUserRecords, steadyStateOnly],
  )

  // The flag comparators read the live flag state through a ref so the column
  // defs stay stable; the sorted-row model re-runs because the `sorting`
  // state array below is rebuilt whenever a flag changes. All SortingState
  // entries stay `desc: false` — the library applies no reversal and each
  // comparator handles its own direction, which is what lets missing values
  // (null) sink to the bottom.
  const flagsRef = useRef(flags)
  flagsRef.current = flags

  const metricSortingFn = useCallback<SortingFn<TableRow>>((rowA, rowB, columnId) => {
    if (isInfinityScoreKey(columnId) && rowA.original.score && rowB.original.score) {
      return compareMetric(columnId, rowA.original.score, rowB.original.score)
    }
    const a = rowA.original.score ? getMetricValue(rowA.original.score, columnId) : null
    const b = rowB.original.score ? getMetricValue(rowB.original.score, columnId) : null
    if (a === null && b === null) return 0
    if (a === null) return 1
    if (b === null) return -1
    return a < b ? -1 : a > b ? 1 : 0
  }, [])
  const makeFlagSortingFn = useCallback((flag: BoolScoreKey): SortingFn<TableRow> => (rowA, rowB) => {
    const a = rowA.original.score?.[flag]
    const b = rowB.original.score?.[flag]
    if (a == null && b == null) return 0
    if (a == null) return 1
    if (b == null) return -1
    const desc = flagsRef.current[FLAG_STATE_KEYS[flag]] === 'desc'
    return desc ? Number(b) - Number(a) : Number(a) - Number(b)
  }, [])

  const columns = useMemo<ColumnDef<TableRow>[]>(() => [
    ...metrics.map((key) => ({
      id: key,
      accessorFn: (row: TableRow) => (row.score ? getMetricValue(row.score, key) : null),
      sortingFn: metricSortingFn,
    })),
    ...flagOrder.map((flag) => ({
      id: flag,
      accessorFn: (row: TableRow) => row.score?.[flag],
      sortingFn: makeFlagSortingFn(flag),
    })),
  ], [metrics, flagOrder, metricSortingFn, makeFlagSortingFn])

  // O, T and L, when active, are a fixed prefix in that order ahead of the
  // metric chain. Metrics are always ascending (best first); priority is
  // expressed by chain order, which is changed by dragging headers, never
  // by clicking them.
  const sorting = useMemo<SortingState>(() => {
    const state: SortingState = activeFlagSorting(flags)
    for (const key of visibleChain) state.push({ id: key, desc: false })
    return state
  }, [flags, visibleChain])

  const table = useReactTable({
    data: rows,
    columns,
    state: { sorting },
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
  })

  const switchMode = (m: TableMode) => {
    setMode(m)
    saveSetting(prefix + 'mode', m)
  }

  useEffect(() => {
    saveSetting(prefix + 'chain', JSON.stringify(chains))
  }, [chains, prefix])

  const dropOn = (target: string) => {
    const key = dragKeyRef.current
    if (!key || key === target) return
    setChains((c) => {
      const arr = [...c[chainKey]]
      const from = arr.indexOf(key)
      const to = arr.indexOf(target)
      if (from === -1 || to === -1) return c
      arr.splice(from, 1)
      arr.splice(to, 0, key)
      return { ...c, [chainKey]: arr }
    })
  }

  const cycleFlag = (flag: BoolScoreKey) => {
    setFlags((f) => {
      const key = FLAG_STATE_KEYS[flag]
      const updated = { ...f, [key]: nextFlagState(flag, f[key]) }
      saveSetting(prefix + 'flags', JSON.stringify(updated))
      return updated
    })
  }

  // Anchored to the gear button with fixed positioning: the table wrap
  // scrolls and would clip an absolutely positioned child.
  const toggleManager = () => {
    if (managerPos !== null) {
      setManagerPos(null)
      return
    }
    const rect = gearRef.current?.getBoundingClientRect()
    setManagerPos({
      top: rect ? rect.bottom + 6 : 96,
      right: rect ? Math.max(8, window.innerWidth - rect.right) : 16,
    })
  }

  const sortParts = useMemo(() => {
    const parts: string[] = []
    for (const k of visibleChain) parts.push(METRIC_LABELS[k] ?? k)
    return parts
  }, [visibleChain])

  const userNames = useMemo(() => rows.filter((row) => row.isUser).map((row) => row.name ?? ''), [rows])
  const { tableRef, longestNameWidth } = useRecordsNameWidth(
    userNames, !shared.loading && !shared.error && shared.recordsReady,
  )
  const { minTableWidth, rankWidth } = getRecordsTableLayout(visibleChain.length, longestNameWidth, flagOrder.length)

  const sortTitle = sortParts.length > 0
    ? `Sorted by ${sortParts.join(', then ')} — metrics ascend (best first). Drag a metric header to reorder the chain.`
    : 'No sort keys.'

  if (shared.loading || (!shared.error && !shared.recordsReady)) {
    return (
      <div className="records-table records-table-state-wrap">
        <Spinner size="lg" label="Loading records..." />
      </div>
    )
  }
  if (shared.error) {
    return (
      <div className="records-table">
        <Banner status="error" title="Failed to load records" description={shared.error} />
      </div>
    )
  }

  let leaderboardRank = 0

  return (
    <div className={ollb ? 'records-table records-table--ollb' : 'records-table'}>
      <div className="records-table-toolbar">
        {ollb ? (
          <Text type="label" size="sm" className="records-table-victory">@V</Text>
        ) : (
          <SegmentedControl
            size="sm"
            label="Table metric mode"
            value={mode}
            onChange={(next) => switchMode(next as TableMode)}
          >
            <SegmentedControlItem value="v" label="@V" />
            <SegmentedControlItem value="inf" label="@∞" />
          </SegmentedControl>
        )}
        <span className="records-table-sort" title={sortTitle}>
          {sortParts.length > 0 ? `Sorted by ${sortParts.join(' → ')}` : 'No sort keys'}
        </span>
        <span className="records-table-count">
          <Badge
            variant="neutral"
            label={`${leaderboardCount} records${userCount > 0 ? ` · ${userCount} yours` : ''}`}
          />
        </span>
      </div>
      <div className="records-table-wrap">
        <div className="records-table-sizing" style={{ minWidth: minTableWidth }}>
          <table ref={tableRef} className="records-table-table" style={{ minWidth: minTableWidth }}>
            <thead>
              <tr>
                <th className="records-table-th records-table-th-rank" style={{ width: rankWidth }} title="Leaderboard rank">#</th>
                {visibleChain.map((key, i) => {
                  const { letter, inf } = METRIC_LETTERS[key] ?? { letter: key }
                  return (
                    <th
                      key={key}
                      className={`records-table-th records-table-th-metric ${dragOverKey === key ? 'is-drop-target' : ''}`}
                      draggable
                      onDragStart={(e) => {
                        dragKeyRef.current = key
                        e.dataTransfer.setData('text/plain', key)
                        e.dataTransfer.effectAllowed = 'move'
                      }}
                      onDragOver={(e) => {
                        e.preventDefault()
                        e.dataTransfer.dropEffect = 'move'
                      }}
                      onDragEnter={() => setDragOverKey(key)}
                      onDrop={() => {
                        dropOn(key)
                        setDragOverKey(null)
                      }}
                      onDragEnd={() => {
                        dragKeyRef.current = null
                        setDragOverKey(null)
                      }}
                      title={`${METRIC_LABELS[key] ?? key} — drag to reorder sort priority`}
                    >
                      {i > 0 && <span className="records-table-chain-arrow" aria-hidden="true">›</span>}
                      <span className="records-table-letter">{letter}{inf && <span className="records-table-inf">∞</span>}</span>
                    </th>
                  )
                })}
                {flagOrder.map((flag) => {
                  const state = flags[FLAG_STATE_KEYS[flag]]
                  return (
                    <th
                      key={flag}
                      className={`records-table-th records-table-th-flag records-table-flag-${flag} ${state ? 'is-active' : ''}`}
                      onClick={() => cycleFlag(flag)}
                      title={FLAG_TITLES[flag]}
                    >
                      <span className="records-table-letter">{FLAG_LABELS[flag][0]}</span>
                      <span className="records-table-flag-glyph">{state ? FLAG_GLYPHS[state] : '−'}</span>
                    </th>
                  )
                })}
                <th className="records-table-th records-table-th-cat" title="Solution categories">
                  <span className="records-table-cat-head">
                    <span>Category</span>
                    {!ollb && (
                      <button
                        ref={gearRef}
                        type="button"
                        data-cat-toggle
                        className={`records-table-cat-gear${managerPos !== null ? ' is-open' : ''}`}
                        title="Custom categories"
                        aria-label="Custom categories"
                        onClick={toggleManager}
                      >
                        <Settings2 size={13} aria-hidden="true" />
                      </button>
                    )}
                  </span>
                </th>
              </tr>
            </thead>
            <tbody>
              {table.getRowModel().rows.map((row) => {
                const rank = row.original.isUser ? null : ++leaderboardRank
                const UserMarker = row.original.green ? GreenUserMarker : RedUserMarker
                const record = row.original.record
                const userRecord = row.original.userRecord
                const play = userRecord
                  ? () => onPlayUserSolution(userRecord)
                  : record && (record.gif || record.solution) ? () => onPlayRecord(record) : undefined
                const customNames = row.original.customCategories.map((c) => c.name).join(', ')
                const title = [
                  row.original.smart ?? row.original.full,
                  row.original.categories,
                  customNames ? `Custom: ${customNames}` : null,
                  play ? 'Click to view solution replay' : null,
                ].filter(Boolean).join('\n')
                return (
                  <tr
                    key={row.original.key}
                    className={[
                      'records-table-row',
                      row.original.isUser ? 'records-table-row-user' : '',
                      play ? 'records-table-row-clickable' : '',
                    ].filter(Boolean).join(' ')}
                    title={title || undefined}
                    tabIndex={play ? 0 : undefined}
                    onClick={play}
                    onKeyDown={play ? (event) => {
                      if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); play() }
                    } : undefined}
                  >
                    <td className="records-table-td records-table-td-rank">
                      {row.original.isUser ? (
                        <span
                          className="records-table-user"
                          title={row.original.green ? 'On the Pareto frontier' : 'Dominated'}
                        >
                          <svg
                            className="records-table-user-marker"
                            width={12}
                            height={12}
                            viewBox="-6 -6 12 12"
                            aria-hidden="true"
                            focusable="false"
                          >
                            <UserMarker cx={0} cy={0} />
                          </svg>
                          <span className="records-table-user-name" title={row.original.name ?? undefined}>{row.original.name}</span>
                        </span>
                      ) : rank}
                    </td>
                    {visibleChain.map((key) => (
                      <td key={key} className="records-table-td records-table-td-num">
                        {metricCellText(row.original.score, key)}
                      </td>
                    ))}
                    {flagOrder.map((flag) => (
                      <td key={flag} className={`records-table-td records-table-td-flag records-table-flag-${flag}`}>
                        {row.original.score?.[flag] == null ? (
                          <span title={flag === 'looping' ? 'Looping unknown (legacy score or unfinished steady-state analysis)' : `${FLAG_LABELS[flag]} unavailable`}>–</span>
                        ) : row.original.score[flag] && (
                          <span
                            className="records-table-flag-dot"
                            style={{ background: flagColors[flag] }}
                            title={FLAG_LABELS[flag]}
                          />
                        )}
                      </td>
                    ))}
                    <td className="records-table-td records-table-td-cat">
                      {row.original.categories ?? ''}
                      {row.original.customCategories.length > 0 && (
                        <span className="records-table-cat-chips">
                          {row.original.customCategories.map((badge) => (
                            <span
                              key={badge.id}
                              className="records-table-cat-chip"
                              title={`Custom category ${badge.name}\n${badge.expression}`}
                            >
                              <Token size="sm" label={badge.name} description={badge.expression} />
                            </span>
                          ))}
                        </span>
                      )}
                    </td>
                  </tr>
                )
              })}
              {rows.length === 0 && (
                <tr><td className="records-table-empty" colSpan={visibleChain.length + flagOrder.length + 2}>No records</td></tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
      {!ollb && managerPos !== null && (
        <CategoryManager
          position={managerPos}
          categories={customState.categories}
          addCategory={customState.addCategory}
          updateCategory={customState.updateCategory}
          removeCategory={customState.removeCategory}
          toggleCategory={customState.toggleCategory}
          onClose={() => setManagerPos(null)}
        />
      )}
    </div>
  )
}

// Never write one board's mounted sort or category state into the other store.
export default memo(function RecordsTable(props: RecordsTableProps) {
  return <RecordsGrid key={props.ollb ? 'ollb' : 'om'} {...props} />
})
