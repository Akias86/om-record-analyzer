import { memo, useState, useCallback, useDeferredValue, useEffect, useMemo, useRef } from 'react'
import type { DragEvent, ReactNode } from 'react'
import { Badge } from '@astryxdesign/core/Badge'
import { Button } from '@astryxdesign/core/Button'
import { Collapsible } from '@astryxdesign/core/Collapsible'
import { EmptyState } from '@astryxdesign/core/EmptyState'
import { HStack } from '@astryxdesign/core/HStack'
import { ProgressBar } from '@astryxdesign/core/ProgressBar'
import { SideNav, SideNavHeading, SideNavItem } from '@astryxdesign/core/SideNav'
import { Spinner } from '@astryxdesign/core/Spinner'
import { Text } from '@astryxdesign/core/Text'
import { TextInput } from '@astryxdesign/core/TextInput'
import { VStack } from '@astryxdesign/core/VStack'
import { FlaskConical, History, LayoutDashboard, Send, Sparkles, Trash2, Trophy, Upload } from 'lucide-react'
import { DispersionButton } from './DispersionButton'
import { getPuzzleTree } from '../api/om'
import type { CollectionTreeNode } from '../api/om'
import { PUZZLE_TYPE_LABELS } from '../types'
import { useUserSolutions } from '../state/userSolutions'
import { getManifold } from '../lib/manifold'
import './Sidebar.css'

// iOS Safari (incl. iPadOS desktop mode) has no folder picker: webkitdirectory
// would break the file input, so fall back to plain multi-file selection.
export function isIOSDevice(nav: { userAgent: string; platform: string; maxTouchPoints: number }): boolean {
  return /iP(hone|ad|od)/.test(nav.userAgent) || (nav.platform === 'MacIntel' && nav.maxTouchPoints > 1)
}

interface SidebarProps {
  selectedPuzzleId: string | null
  onSelectPuzzle: (puzzleId: string | null) => void
  expandCollectionId?: string | null
  expandGroupId?: string | null
}

export default function Sidebar(props: SidebarProps) {
  const [tree, setTree] = useState<CollectionTreeNode[]>([])
  const [loading, setLoading] = useState(true)
  useEffect(() => {
    getPuzzleTree()
      .then((data) => {
        setTree(data)
        setLoading(false)
      })
      .catch(() => setLoading(false))
  }, [])

  return <PuzzleSidebar {...props} tree={tree} loading={loading} footer={<SolutionUpload {...props} />} />
}

export function SolutionUpload({ selectedPuzzleId, onSelectPuzzle, onSubmitFrontier }: SidebarProps & {
  onSubmitFrontier?: () => void
}) {
  const [frontierExpanded, setFrontierExpanded] = useState(false)
  const [dragOver, setDragOver] = useState(false)
  const {
    records,
    uploading,
    progress,
    skipped,
    duplicated,
    lastUploadTotal,
    storageWarning,
    frontierSummary,
    frontierLoading,
    frontierProgress,
    addFiles,
    clear,
  } = useUserSolutions()
  const inputRef = useRef<HTMLInputElement>(null)
  const ios = useMemo(() => isIOSDevice(navigator), [])

  useEffect(() => {
    const el = inputRef.current
    if (el && !ios) {
      el.setAttribute('webkitdirectory', '')
      el.setAttribute('directory', '')
    }
  }, [ios])

  const handleFiles = useCallback((files: FileList | File[]) => {
    void addFiles(files)
  }, [addFiles])

  const onDrop = useCallback((e: DragEvent<HTMLDivElement>) => {
    e.preventDefault()
    setDragOver(false)
    if (uploading) return
    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      handleFiles(e.dataTransfer.files)
    }
  }, [handleFiles, uploading])

  const prevGreenCountRef = useRef(0)
  useEffect(() => {
    const greenCount = frontierSummary?.greenCount ?? 0
    // Auto-expand only when greens first appear; incremental merges during
    // an upload must not re-expand a list the user collapsed manually.
    if (greenCount > 0 && prevGreenCountRef.current === 0) setFrontierExpanded(true)
    prevGreenCountRef.current = greenCount
  }, [frontierSummary])

  return (
    <div
      className={`sidebar-upload-panel${uploading ? ' is-disabled' : ''}${dragOver ? ' is-drag-over' : ''}`}
      onDragOver={(e) => {
        if (!uploading) {
          e.preventDefault()
          setDragOver(true)
        }
      }}
      onDragLeave={() => setDragOver(false)}
      onDrop={onDrop}
    >
      <input
        ref={inputRef}
        type="file"
        accept=".solution"
        className="sidebar-file-input"
        multiple
        onChange={(e) => {
          if (e.target.files) handleFiles(e.target.files)
          e.target.value = ''
        }}
      />
      <Button
        variant="primary"
        size="sm"
        width="100%"
        icon={<Upload size={14} />}
        isLoading={uploading}
        isDisabled={uploading}
        label={frontierLoading && progress?.done === progress?.total ? 'Checking frontier'
          : uploading ? `Verifying ${progress?.done ?? 0}/${progress?.total ?? 0}`
          : `${onSubmitFrontier ? 'Import' : 'Upload'} .solution ${ios ? 'files' : 'folder'}`}
        onClick={() => { if (!uploading) inputRef.current?.click() }}
      />
      {uploading && progress && progress.total > 0 && (
        <ProgressBar
          label="Verifying solutions"
          isLabelHidden
          value={progress.done}
          max={Math.max(1, progress.total)}
          variant="accent"
        />
      )}
      {records.length > 0 && (
        <HStack justify="between" vAlign="center" gap={1.5} className="sidebar-upload-meta">
          <Text type="supporting" size="xsm" hasTabularNumbers>
            Loaded {records.length}
            {!uploading && duplicated > 0 ? ` · dup ${duplicated}` : ''}
            {!uploading && skipped > 0 ? ` · skip ${skipped}` : ''}
            {frontierLoading
              ? ` · frontier ${frontierProgress?.done ?? 0}/${frontierProgress?.total ?? 0}${frontierProgress && frontierProgress.cacheHits > 0 ? ` (${frontierProgress.cacheHits} cached)` : ''}`
              : ''}
          </Text>
          {!uploading && (
            <Button
              variant="ghost"
              size="sm"
              icon={<Trash2 size={12} />}
              label="Clear"
              onClick={clear}
            />
          )}
        </HStack>
      )}
      {storageWarning && (
        <div className="sidebar-warning" role="status">
          {storageWarning}
        </div>
      )}
      {onSubmitFrontier && records.length > 0 && !uploading && (
        <Button label="Submit frontier…" icon={<Send size={14} />} width="100%" size="sm"
          isDisabled={frontierLoading} onClick={onSubmitFrontier} />
      )}
      {frontierSummary && frontierSummary.greenCount > 0 && (
        <div className="sidebar-frontier-card">
          <Collapsible
            isOpen={frontierExpanded}
            onOpenChange={setFrontierExpanded}
            chevronPosition="start"
            trigger={
              <HStack gap={1.5} vAlign="center">
                <Sparkles size={13} className="sidebar-frontier-icon" />
                <Text type="label" size="sm" color="accent">
                  {frontierSummary.greenCount} on Pareto frontier
                </Text>
              </HStack>
            }
          >
            <ul className="sidebar-frontier-list">
              {frontierSummary.records.map((r) => (
                <li key={r.id} className="sidebar-frontier-item">
                  <button
                    type="button"
                    className={`sidebar-frontier-row${selectedPuzzleId === r.puzzleId ? ' active' : ''}`}
                    onClick={() => onSelectPuzzle(r.puzzleId)}
                  >
                    <span className="sidebar-frontier-name">{r.solutionName ?? '(unnamed)'}</span>
                    <span className="sidebar-frontier-puzzle">{r.puzzleId}</span>
                  </button>
                  <span className="sidebar-frontier-chips">
                    {r.manifoldIds.map((mid) => (
                      <Badge key={mid} variant="green" label={getManifold(mid)?.label ?? mid} />
                    ))}
                  </span>
                </li>
              ))}
            </ul>
          </Collapsible>
        </div>
      )}
      {!uploading && records.length === 0 && lastUploadTotal > 0 && (
        <Text type="supporting" size="xsm">
          Skipped {skipped} file{skipped === 1 ? '' : 's'}
        </Text>
      )}
    </div>
  )
}

const ollbPages = [
  { view: 'overview', label: 'Overview', href: '#/', icon: LayoutDashboard },
  { view: 'recent', label: 'Recent uploads', href: '#/recent', icon: History },
  { view: 'weekly', label: 'Weekly challenge', href: '#/weekly', icon: Trophy },
] as const

interface PuzzleSidebarProps extends SidebarProps {
  tree: CollectionTreeNode[]
  loading?: boolean
  footer?: ReactNode
  ollb?: boolean
  ollbView?: typeof ollbPages[number]['view'] | 'detail'
  onNavigate?: () => void
}

function useExpandedItems(revealId?: string | null) {
  // An absent key has never been opened. Keep visited branches mounted for the
  // collapse animation and to avoid mounting their rows again on every toggle.
  const [expanded, setExpanded] = useState(() => new Map<string, boolean>())
  const setOpen = useCallback((id: string, open: boolean) => {
    setExpanded(prev => prev.get(id) === open ? prev : new Map(prev).set(id, open))
  }, [])
  useEffect(() => {
    if (revealId) setOpen(revealId, true)
  }, [revealId, setOpen])
  return [expanded, setOpen] as const
}

type PuzzleNode = CollectionTreeNode['groups'][number]['puzzles'][number]

const PuzzleRow = memo(function PuzzleRow({ puzzle, selected, onSelectPuzzle, path }: {
  puzzle: PuzzleNode
  selected: boolean
  onSelectPuzzle: SidebarProps['onSelectPuzzle']
  path?: string
}) {
  return (
    <section role="none" id={`puzzle-${puzzle.id}`} title={path}>
      <SideNavItem
        size="sm"
        label={puzzle.displayName}
        isSelected={selected}
        onClick={() => onSelectPuzzle(selected ? null : puzzle.id)}
        endContent={puzzle.type !== 'NORMAL' ? (
          <Text className="sidebar-type-tag">{PUZZLE_TYPE_LABELS[puzzle.type] ?? puzzle.type}</Text>
        ) : undefined}
      />
    </section>
  )
})

export function PuzzleSidebar({
  tree, loading, footer, ollb, ollbView, onNavigate, selectedPuzzleId, onSelectPuzzle, expandCollectionId, expandGroupId,
}: PuzzleSidebarProps) {
  const [expandedCollections, setCollectionOpen] = useExpandedItems(expandCollectionId)
  const [expandedGroups, setGroupOpen] = useExpandedItems(expandGroupId)
  const [search, setSearch] = useState('')

  // A leading "P" matches every puzzle ID. Let the next keystroke interrupt
  // that render while keeping the controlled input up to date.
  const query = useDeferredValue(search.trim().toLowerCase())
  const searchResults = useMemo(() => {
    if (!query) return null
    const results: Array<{ puzzle: PuzzleNode; path: string }> = []
    for (const col of tree) {
      for (const grp of col.groups) {
        for (const puz of grp.puzzles) {
          if (puz.displayName.toLowerCase().includes(query) || puz.id.toLowerCase().includes(query)) {
            results.push({ puzzle: puz, path: `${col.displayName} / ${grp.displayName}` })
          }
        }
      }
    }
    return results
  }, [tree, query])

  const catalog = useMemo(() => {
    const row = (puzzle: PuzzleNode, path?: string) => (
      <PuzzleRow key={puzzle.id} puzzle={puzzle} path={path}
        selected={selectedPuzzleId === puzzle.id} onSelectPuzzle={onSelectPuzzle} />
    )
    if (searchResults) {
      return searchResults.length ? (
        <VStack className="sidebar-search-results" gap={0.5}>
          {searchResults.map(({ puzzle, path }) => row(puzzle, path))}
        </VStack>
      ) : (
        <VStack paddingBlock={4} paddingInline={2}>
          <EmptyState isCompact title="No matching puzzles" description="Try searching by puzzle name or ID." />
        </VStack>
      )
    }

    // SideNavItem needs a child even before the first expansion to expose its toggle.
    return tree.map(col => (
      <SideNavItem
        key={col.id}
        label={col.displayName}
        collapsible={{
          isCollapsed: !expandedCollections.get(col.id),
          onCollapsedChange: collapsed => setCollectionOpen(col.id, !collapsed),
        }}
      >
        {expandedCollections.has(col.id) ? col.groups.map(grp => (
          <SideNavItem
            key={grp.id}
            size="sm"
            label={grp.displayName}
            endContent={<Text className="sidebar-count-pill">{grp.puzzles.length}</Text>}
            collapsible={{
              isCollapsed: !expandedGroups.get(grp.id),
              onCollapsedChange: collapsed => setGroupOpen(grp.id, !collapsed),
            }}
          >
            {expandedGroups.has(grp.id) ? grp.puzzles.map(puzzle => row(puzzle)) : <></>}
          </SideNavItem>
        )) : <></>}
      </SideNavItem>
    ))
  }, [tree, searchResults, selectedPuzzleId, onSelectPuzzle, expandedCollections, setCollectionOpen, expandedGroups, setGroupOpen])

  const selectionReveal = useRef({ puzzleId: selectedPuzzleId, done: false })
  useEffect(() => {
    if (selectionReveal.current.puzzleId !== selectedPuzzleId) {
      selectionReveal.current = { puzzleId: selectedPuzzleId, done: false }
    }
    const reveal = selectionReveal.current
    if (!selectedPuzzleId || reveal.done) return
    const row = document.getElementById(`puzzle-${selectedPuzzleId}`)
    if (!row || row.closest('[inert]')) return

    // Wait for the group to stop clipping the row before scrolling to it.
    const transitions: Promise<Animation>[] = []
    for (let group = row.closest('[role="group"]'); group; group = group.parentElement?.closest('[role="group"]') ?? null) {
      transitions.push(...group.getAnimations().map((animation) => animation.finished))
    }
    let active = true
    void Promise.allSettled(transitions).then(() => {
      if (!active) return
      reveal.done = true
      row.scrollIntoView({ block: 'nearest' })
    })
    return () => { active = false }
  }, [selectedPuzzleId, tree, searchResults, expandedCollections, expandedGroups])

  return (
    <SideNav
      aria-label={ollb ? 'Leaderboard navigation' : 'Puzzle navigation'}
      resizable={{ defaultWidth: 296, minWidth: 244, maxWidth: 420, autoSaveId: ollb ? 'ollb-sidebar-width' : 'om-sidebar-width' }}
      header={
        <SideNavHeading
          heading="OM Record Analyzer"
          subheading={ollb ? 'Opus Magnum LLM Leaderboard' : 'Opus Magnum Leaderboard'}
          icon={
            <span className="sidebar-brand-mark" aria-hidden="true">
              <FlaskConical size={17} />
            </span>
          }
        />
      }
      topContent={
        <VStack className="sidebar-top-content">
          {ollb ? (
            <VStack gap={0.5}>
              {ollbPages.map(({ view, label, href, icon: Icon }) => (
                <SideNavItem key={view} size="sm" label={label} icon={<Icon size={16} />}
                  href={href} isSelected={ollbView === view}
                  onClick={event => {
                    if (event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
                    onNavigate?.()
                  }} />
              ))}
            </VStack>
          ) : (
            <HStack className="sidebar-llm-slot">
              <DispersionButton size="sm" href="/llm/" label="LLM Leaderboard" />
            </HStack>
          )}
          <VStack className="sidebar-search-box">
            <TextInput
              type="search"
              label="Search puzzles"
              isLabelHidden
              startIcon="search"
              hasClear
              size="sm"
              width="100%"
              placeholder="Search puzzles..."
              value={search}
              onChange={(val) => setSearch(val)}
            />
          </VStack>
        </VStack>
      }
      footer={footer}
    >
      {loading ? (
        <VStack padding={4} align="center">
          <Spinner size="md" label="Loading puzzles..." />
        </VStack>
      ) : catalog}
    </SideNav>
  )
}
