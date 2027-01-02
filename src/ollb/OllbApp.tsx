import { lazy, Suspense, useCallback, useEffect, useMemo, useState, type ComponentProps } from 'react'
import { Theme } from '@astryxdesign/core/theme'
import { AppShell } from '@astryxdesign/core/AppShell'
import { Drawer } from '@astryxdesign/core/Drawer'
import { Banner } from '@astryxdesign/core/Banner'
import { Button } from '@astryxdesign/core/Button'
import { EmptyState } from '@astryxdesign/core/EmptyState'
import { Spinner } from '@astryxdesign/core/Spinner'
import { VStack } from '@astryxdesign/core/VStack'
import { useMediaQuery } from '@astryxdesign/core/hooks'
import { Menu } from 'lucide-react'
import { PuzzleSidebar, SolutionUpload } from '../components/Sidebar'
import { UserSolutionsProvider, type UserSolutionRecord } from '../state/userSolutions'
import { analyzerTheme } from '../themes'
import { ThemeModeContext, type ThemeMode } from '../state/themeMode'
import { loadSetting, saveSetting } from '../lib/settings'
import { puzzleHash } from '../lib/routes'
import { LLM_BOARD, llmPages, localReplayTitle, useLeaderboardTitle } from '../lib/labels'
import { chapter, getChampions, getFrontier, getPastRecord, getPuzzles, puzzleTree, type Puzzle } from './api'
import { readRoute } from './navigation'
import { useRequest } from '../state/useRequest'
import { Overview } from './Overview'
import { RecentUploads } from './RecentUploads'
import { WeeklyChallenge } from './WeeklyChallenge'
import Detail from './Detail'
import './ollb.css'

const GifViewer = lazy(() => import('../components/pareto/GifViewer').then(m => ({ default: m.GifViewer })))
const SubmissionDialog = lazy(() => import('./SubmissionDialog'))
type Replay = Omit<ComponentProps<typeof GifViewer>, 'open' | 'onClose' | 'url'>

function currentRoute() {
  return readRoute(location.hash, history.state)
}

function initialTheme(): ThemeMode {
  const mode = loadSetting('ollb:themeMode', loadSetting('om-app:themeMode', 'system'))
  return mode === 'light' || mode === 'dark' ? mode : 'system'
}

export default function OllbApp() {
  const [mode, setMode] = useState(initialTheme)
  const [route, setRoute] = useState(currentRoute)
  const { view, puzzleId, recordId, invalid } = route
  const overview = view === 'overview'
  const narrow = useMediaQuery('(max-width: 47.99rem)')
  const compactMenu = useMediaQuery('(max-width: 25rem)')
  const [menuOpen, setMenuOpen] = useState(false)
  const [reviewOpen, setReviewOpen] = useState(false)
  const [uploadsVersion, setUploadsVersion] = useState(0)
  const selectPuzzle = useCallback((id: string | null) => {
    setMenuOpen(false)
    location.hash = id ? puzzleHash(id) : '#/'
  }, [])
  const [local, setLocal] = useState<UserSolutionRecord | null>(null)
  const refreshRoute = useCallback(() => {
    setLocal(null)
    setRoute(currentRoute())
  }, [])
  useEffect(() => {
    window.addEventListener('popstate', refreshRoute)
    window.addEventListener('hashchange', refreshRoute)
    return () => {
      window.removeEventListener('popstate', refreshRoute)
      window.removeEventListener('hashchange', refreshRoute)
    }
  }, [refreshRoute])

  // The URL identifies the solution. Only this tab's history remembers the
  // view behind the overlay, so copied links open directly on that puzzle.
  const play = useCallback((hash: string) => {
    // A second click while the first replay is loading replaces it.
    if (currentRoute().recordId) history.replaceState(history.state, '', hash)
    else history.pushState({ ollb: view }, '', hash)
    refreshRoute()
  }, [view, refreshRoute])
  const close = useCallback(() => {
    if (local) return setLocal(null)
    if (route.internal) return history.back()
    history.replaceState(null, '', puzzleId ? puzzleHash(puzzleId) : '#/')
    refreshRoute()
  }, [local, route.internal, puzzleId, refreshRoute])

  const champions = useRequest(overview && !invalid ? getChampions : null)
  // The overview already includes the directory. Deep links only need /puzzles.
  const [catalog, setCatalog] = useState<Puzzle[]>()
  const directory = useRequest(!overview && !invalid && !catalog ? getPuzzles : null)
  useEffect(() => {
    const entries = champions.data ?? directory.data
    if (entries) setCatalog(entries)
  }, [champions.data, directory.data])
  const index = overview ? champions : directory
  const puzzles = champions.data ?? catalog ?? directory.data
  const tree = useMemo(() => puzzleTree(puzzles ?? []), [puzzles])
  const puzzle = puzzles?.find(p => p.id === puzzleId)
  const loadFrontier = useCallback((signal: AbortSignal) => getFrontier(puzzle!, signal), [puzzle])
  const frontier = useRequest(puzzle ? loadFrontier : null)
  const current = frontier.data?.find(row => row.id === String(recordId))
  const loadPast = useCallback((signal: AbortSignal) => getPastRecord(puzzle!, recordId!, signal), [puzzle, recordId])
  const past = useRequest(recordId && puzzle && frontier.data && !current ? loadPast : null)
  const record = current ?? past.data
  const playing = useMemo<Replay | null>(() => {
    if (local && puzzle?.id === local.puzzleId) return {
      puzzleId: puzzle.id, puzzleName: puzzle.name, title: localReplayTitle(local),
      solutionUrl: null, solutionKey: local.solutionKey, fileName: local.fileName,
    }
    if (!record) return null
    return {
      puzzleId: record.puzzle.id, puzzleName: record.puzzle.displayName,
      title: `#${record.id} · ${record.fullFormattedScore}${record.active ? '' : ' · No longer on the frontier'}`,
      solutionUrl: record.solution, comment: record.comment,
    }
  }, [local, puzzle, record])
  const [previous, setPrevious] = useState<Replay | null>(null)
  useEffect(() => { if (playing) setPrevious(playing) }, [playing])
  const viewer = playing ?? previous
  const invalidLink = invalid || (puzzleId && puzzles && !puzzle)
  const pageTitle = puzzle?.name ?? (view === 'detail' ? puzzleId : llmPages[view])
  useLeaderboardTitle(LLM_BOARD, invalidLink ? 'Invalid leaderboard link' : pageTitle)
  const failure = index.error ? index : view === 'detail' && frontier.error ? frontier : null
  const replayError = frontier.error ? frontier : past.error ? past : null
  const selected = view === 'detail' ? puzzle : undefined
  const sidebar = (
    <PuzzleSidebar ollb ollbView={invalidLink ? undefined : view} onNavigate={() => setMenuOpen(false)}
      tree={tree} loading={!puzzles && !failure && !invalidLink}
      footer={puzzles && <SolutionUpload selectedPuzzleId={selected?.id ?? null} onSelectPuzzle={selectPuzzle}
        onSubmitFrontier={() => { setMenuOpen(false); setReviewOpen(true) }} />}
      selectedPuzzleId={selected?.id ?? null} onSelectPuzzle={selectPuzzle}
      expandCollectionId={selected?.collection} expandGroupId={selected && chapter(selected)} />
  )
  // Keep the memoized overview's props stable when toggling the drawer.
  const menu = useMemo(() => narrow && (
    <Button label="Open navigation" variant="secondary" size="sm" icon={<Menu size={14} />}
      isIconOnly={compactMenu} onClick={() => setMenuOpen(true)} />
  ), [narrow, compactMenu])
  return (
    <Theme theme={analyzerTheme} mode={mode}>
      <ThemeModeContext.Provider value={{ mode, setMode: next => {
        setMode(next)
        saveSetting('ollb:themeMode', next)
      } }}>
        <UserSolutionsProvider ollb={puzzles}>
          <AppShell height="fill" variant="surface" contentPadding={0} sideNav={narrow ? undefined : sidebar}>
            {invalidLink || failure ? (
              <VStack height="100%" align="center" justify="center" gap={3}>
                <EmptyState title={invalidLink ? 'Invalid leaderboard link' : view === 'detail' ? 'Could not load records' : 'Could not load leaderboard'}
                  description={failure?.error} actions={failure && <Button label="Retry" onClick={failure.retry} />} />
                {menu}
              </VStack>
            ) : overview && champions.data ? (
              <Overview menu={menu} puzzles={champions.data} onPlay={play} />
            ) : view === 'recent' && puzzles ? (
              <RecentUploads key={uploadsVersion} menu={menu} puzzles={puzzles} onPlay={play} />
            ) : view === 'weekly' && puzzles ? (
              <WeeklyChallenge key={uploadsVersion} menu={menu} puzzles={puzzles} onPlay={play} />
            ) : puzzle ? (
              <Detail menu={menu} puzzle={puzzle} records={frontier.data ?? []} loading={!frontier.data}
                onPlay={play} onPlayUserSolution={setLocal} playbackOpen={!!playing} />
            ) : (
              <VStack height="100%" justify="center" align="center"><Spinner label="Loading leaderboard…" /></VStack>
            )}
          </AppShell>
          {narrow && (
            <Drawer label="Navigation" side="start" width={296} padding={0} isOpen={menuOpen} onOpenChange={setMenuOpen}>
              {sidebar}
            </Drawer>
          )}
          {reviewOpen && puzzles && (
            <Suspense fallback={<Spinner label="Opening submissions…" />}>
              <SubmissionDialog puzzles={puzzles} onClose={() => setReviewOpen(false)} onSubmitted={() => {
                if (overview) champions.retry()
                else if (view === 'recent' || view === 'weekly') setUploadsVersion(n => n + 1)
                else frontier.retry()
              }} />
            </Suspense>
          )}
        </UserSolutionsProvider>
        {recordId && !invalidLink && !failure && !playing && (
          <aside className="ollb-notice">
            <Banner status={replayError || past.data === null ? 'error' : 'info'}
              title={replayError ? 'Could not load replay' : past.data === null ? 'Replay unavailable' : 'Loading replay…'}
              isDismissable dismissLabel="Dismiss" onDismiss={close}
              endContent={replayError && <Button size="sm" label="Retry" onClick={replayError.retry} />} />
          </aside>
        )}
        {viewer && (
          <Suspense fallback={null}>
            <GifViewer open={!!playing} onClose={close} url={null} {...viewer} />
          </Suspense>
        )}
      </ThemeModeContext.Provider>
    </Theme>
  )
}
