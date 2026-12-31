import { useState, useEffect, useCallback, useMemo, lazy, Suspense } from 'react'
import { Theme } from '@astryxdesign/core/theme'
import { AppShell } from '@astryxdesign/core/AppShell'
import { Banner } from '@astryxdesign/core/Banner'
import { Button } from '@astryxdesign/core/Button'
import { EmptyState } from '@astryxdesign/core/EmptyState'
import { Spinner } from '@astryxdesign/core/Spinner'
import { FlaskConical, ShieldCheck } from 'lucide-react'
import { analyzerTheme } from './themes'
import { ThemeModeContext } from './state/themeMode'
import type { ThemeMode } from './state/themeMode'
import { ThemeModeSwitch } from './components/ThemeModeSwitch'
import Sidebar from './components/Sidebar'
import { PuzzleWorkspace } from './components/PuzzleWorkspace'
import { usePuzzleView } from './state/usePuzzleView'
import { fetchPuzzleDetail } from './api/om'
import type { OmPuzzleDetail } from './api/om'
import { UserSolutionsProvider, useUserSolutions } from './state/userSolutions'
import type { UserSolutionRecord } from './state/userSolutions'
import { usePuzzleRecords } from './state/usePuzzleRecords'
import { loadSetting, saveSetting } from './lib/settings'
import { findPlaybackRecord, findUserPlaybackRecord, parseHash, puzzleHash, recordPlaybackTarget } from './lib/routes'
import type { PlaybackTarget, Route } from './lib/routes'
import type { OmRecordDTO } from './types'
import './App.css'

// Recharts, the player client and the validator page stay out of the entry
// chunk: the default Records view must not pay their parse cost.
const TestPage = lazy(() => import('./test/TestPage'))
const GifViewer = lazy(() => import('./components/pareto/GifViewer').then(m => ({ default: m.GifViewer })))

const lazyFallback = (
  <div className="app-lazy-wrap">
    <Spinner size="lg" label="Loading..." />
  </div>
)

function loadInitialThemeMode(): ThemeMode {
  const saved = loadSetting('om-app:themeMode', 'system')
  return saved === 'light' || saved === 'dark' ? saved : 'system'
}

function App() {
  const [route, setRoute] = useState<Route>(() => parseHash(window.location.hash))
  const [themeMode, setThemeModeState] = useState<ThemeMode>(loadInitialThemeMode)

  const setThemeMode = useCallback((next: ThemeMode) => {
    setThemeModeState(next)
    saveSetting('om-app:themeMode', next)
  }, [])

  const themeContextValue = useMemo(
    () => ({ mode: themeMode, setMode: setThemeMode }),
    [themeMode, setThemeMode],
  )

  useEffect(() => {
    const onChange = () => setRoute(parseHash(window.location.hash))
    window.addEventListener('hashchange', onChange)
    return () => window.removeEventListener('hashchange', onChange)
  }, [])

  const navigatePuzzle = useCallback((id: string | null) => {
    if (id) {
      window.location.hash = puzzleHash(id)
    } else if (window.location.hash) {
      history.replaceState(null, '', window.location.pathname + window.location.search)
      setRoute(parseHash(''))
    }
  }, [])

  const playRecord = useCallback((record: OmRecordDTO) => {
    const target = recordPlaybackTarget(record)
    if (target) window.location.hash = puzzleHash(record.puzzle.id, target)
  }, [])

  const playUserSolution = useCallback((record: UserSolutionRecord) => {
    window.location.hash = puzzleHash(record.puzzleId, { kind: 'user', value: record.id })
  }, [])

  const closePlayback = useCallback(() => {
    const current = parseHash(window.location.hash)
    if (!current.puzzleId || !current.playback) return
    // Closing a directly opened link must not navigate away from the app.
    history.replaceState(null, '', puzzleHash(current.puzzleId))
    setRoute(parseHash(window.location.hash))
  }, [])

  return (
    <Theme theme={analyzerTheme} mode={themeMode}>
      <ThemeModeContext.Provider value={themeContextValue}>
        <UserSolutionsProvider>
          {route.validator ? (
            <Suspense fallback={lazyFallback}>
              <TestPage />
            </Suspense>
          ) : (
            <MainApp
              puzzleId={route.puzzleId}
              playback={route.playback}
              onSelectPuzzle={navigatePuzzle}
              onPlayRecord={playRecord}
              onPlayUserSolution={playUserSolution}
              onClosePlayback={closePlayback}
            />
          )}
        </UserSolutionsProvider>
      </ThemeModeContext.Provider>
    </Theme>
  )
}

interface PlaybackView {
  url: string | null
  title: string
  solutionUrl: string | null
  solutionKey?: string
  fileName?: string
  puzzleId: string
  puzzleName: string
  comment?: string | null
}

interface MainAppProps {
  puzzleId: string | null
  playback: PlaybackTarget | null
  onSelectPuzzle: (id: string | null) => void
  onPlayRecord: (record: OmRecordDTO) => void
  onPlayUserSolution: (record: UserSolutionRecord) => void
  onClosePlayback: () => void
}

function MainApp({ puzzleId, playback, onSelectPuzzle, onPlayRecord, onPlayUserSolution, onClosePlayback }: MainAppProps) {
  const [detail, setDetail] = useState<OmPuzzleDetail | null>(null)
  const [expandCollectionId, setExpandCollectionId] = useState<string | null>(null)
  const [expandGroupId, setExpandGroupId] = useState<string | null>(null)
  const tabs = usePuzzleView('om-app:view')
  const shared = usePuzzleRecords(puzzleId, detail?.id === puzzleId ? detail?.type : undefined)
  const { records: userRecords, recordsLoaded } = useUserSolutions()
  const playbackReady = playback?.kind === 'user' ? recordsLoaded : (shared.recordsReady && !shared.loading && !shared.error)
  const playingRecord = playbackReady && puzzleId && playback
    ? findPlaybackRecord(shared.records, puzzleId, playback) : undefined
  const playingUser = recordsLoaded && puzzleId && playback ? findUserPlaybackRecord(userRecords, puzzleId, playback) : undefined
  const playbackOpen = !!(playingUser?.solutionKey || playingRecord?.gif || playingRecord?.solution)
  const activePlayback = useMemo<PlaybackView | null>(() => {
    if (playingUser?.solutionKey) {
      return {
        url: null,
        title: playingUser.solutionName ?? playingUser.fileName ?? '(unnamed)',
        solutionUrl: null,
        solutionKey: playingUser.solutionKey,
        fileName: playingUser.fileName,
        puzzleId: playingUser.puzzleId,
        puzzleName: detail?.id === playingUser.puzzleId ? detail.displayName : playingUser.puzzleId,
      }
    }
    if (playingRecord && (playingRecord.gif || playingRecord.solution)) {
      return {
        url: playingRecord.gif,
        title: playingRecord.fullFormattedScore ?? playingRecord.smartFormattedScore ?? '',
        solutionUrl: playingRecord.solution,
        puzzleId: playingRecord.puzzle.id,
        puzzleName: playingRecord.puzzle.displayName,
        comment: playingRecord.comment ?? null,
      }
    }
    return null
  }, [detail, playingRecord, playingUser])
  // Keep the iframe mounted to reuse its WebGL 2 context, textures and WASM instance.
  const [lastPlayback, setLastPlayback] = useState<PlaybackView | null>(null)
  useEffect(() => {
    if (activePlayback) setLastPlayback(activePlayback)
  }, [activePlayback])
  const playbackView = activePlayback ?? lastPlayback

  useEffect(() => {
    if (!puzzleId) {
      setDetail(null)
      setExpandCollectionId(null)
      setExpandGroupId(null)
      return
    }
    let cancelled = false
    setDetail(null)
    fetchPuzzleDetail(puzzleId)
      .then((d) => {
        if (cancelled) return
        setDetail(d)
        setExpandCollectionId(d.group.collection.id)
        setExpandGroupId(d.group.id)
      })
      .catch(() => { if (!cancelled) setDetail(null) })
    return () => { cancelled = true }
  }, [puzzleId])

  const title = detail?.displayName ?? puzzleId ?? ''
  const puzzleType = detail?.type ?? shared.puzzleType ?? undefined

  return (
    <>
      <AppShell
        height="fill"
        variant="surface"
        contentPadding={0}
        sideNav={
          <Sidebar
            selectedPuzzleId={puzzleId}
            onSelectPuzzle={onSelectPuzzle}
            expandCollectionId={expandCollectionId}
            expandGroupId={expandGroupId}
          />
        }
      >
        {puzzleId ? (
          <PuzzleWorkspace
            puzzleId={puzzleId}
            title={title}
            subtitle={detail ? `${detail.group.collection.displayName} · ${detail.group.displayName}` : undefined}
            puzzleType={puzzleType}
            actions={<Button variant="secondary" size="sm" href="#/validator" icon={<ShieldCheck size={14} />} label="Validator" />}
            shared={shared}
            tabs={tabs}
            onPlayRecord={onPlayRecord}
            onPlayUserSolution={onPlayUserSolution}
            playbackOpen={playbackOpen}
          >
            {playback && playbackReady && !playbackOpen && (
              <div className="app-banner-slot">
                <Banner
                  status="error"
                  title={
                    playback.kind === 'user'
                      ? 'Local solution file unavailable'
                      : 'Replay unavailable'
                  }
                  description={
                    playback.kind === 'user'
                      ? 'This local solution file is unavailable in this browser. Re-upload the .solution file to play it.'
                      : 'This record is unavailable or has no replay.'
                  }
                  isDismissable
                  dismissLabel="Dismiss"
                  onDismiss={onClosePlayback}
                />
              </div>
            )}
          </PuzzleWorkspace>
        ) : (
          <div className="app-placeholder">
            <div className="app-placeholder-toolbar">
              <ThemeModeSwitch />
            </div>
            <div className="app-placeholder-center">
              <EmptyState
                headingLevel={1}
                icon={<FlaskConical size={40} strokeWidth={1.6} />}
                title="Select an Opus Magnum puzzle"
                description="Browse campaigns, journal chapters, and tournaments in the sidebar to inspect leaderboard records, custom categories, and multi-dimensional Pareto frontiers."
                actions={
                  <Button
                    variant="primary"
                    href="#/validator"
                    icon={<ShieldCheck size={16} />}
                    label="Open Solution Validator"
                  />
                }
              />
            </div>
          </div>
        )}
      </AppShell>
      {playbackView && (
        <Suspense fallback={null}>
          <GifViewer
            {...playbackView}
            open={playbackOpen}
            onClose={onClosePlayback}
          />
        </Suspense>
      )}
    </>
  )
}

export default App
