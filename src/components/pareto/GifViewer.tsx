import { useCallback, useEffect, useRef, useState } from 'react'
import { ChevronRight, X } from 'lucide-react'
import { Text } from '@astryxdesign/core/Text'
import { createPlayerClient, type PlayerClient, type PlayerError, type PlayerState } from '../../lib/player/client.js'
import { fetchPlayerUrl } from '../../api/config'
import { loadSolutionBytes } from '../../lib/player/solution'
import { useEscapeKey } from './useEscapeKey'
import { usePlayerLayout } from './usePlayerLayout'
import { PlaybackSpeedControl } from './PlaybackSpeedControl'
import { DEFAULT_PLAYBACK_SPEED } from './playbackSpeed'
import './GifViewer.css'

interface GifViewerProps {
  open: boolean
  url: string | null
  title: string
  solutionUrl: string | null
  solutionKey?: string
  fileName?: string
  puzzleId: string | null
  puzzleName: string | null
  comment?: string | null
  onClose: () => void
  /** Override the complete om-web-player URL for this viewer. */
  playerUrl?: string
}

type MediaStatus = 'loading' | 'streaming' | 'loaded' | 'error'

// Keep the independent omclone preview alongside the embedded simulator.
const REPLAY_VIEWER_URL = 'https://ssk97.github.io/display/demo.html'
const REPLAY_VIEWER_ORIGIN = new URL(REPLAY_VIEWER_URL).origin
const REPLAY_HANDSHAKE_TIMEOUT_MS = 20000

function solutionFilename(puzzleName: string | null, title: string): string {
  const base = `${puzzleName ?? 'solution'}-${title}`.replace(/[^a-zA-Z0-9.()-]+/g, '_')
  return `${base}.solution`
}

async function fetchBytes(url: string, signal: AbortSignal): Promise<ArrayBuffer> {
  const res = await fetch(url, { signal })
  if (!res.ok) throw new Error(`HTTP ${res.status}`)
  return res.arrayBuffer()
}

function isPlayerAbort(error: unknown): boolean {
  const code = (error as Partial<PlayerError> | null)?.code
  return code === 'ABORTED' || code === 'DISPOSED' || (error as Error | null)?.name === 'AbortError'
}

export function GifViewer({ open, url, title, solutionUrl, solutionKey, fileName, puzzleId, puzzleName, comment, onClose, playerUrl }: GifViewerProps) {
  const hasSolution = !!(solutionKey || solutionUrl)
  const [commentOpen, setCommentOpen] = useState(false)
  // A different record's comment starts collapsed again.
  useEffect(() => { setCommentOpen(false) }, [comment])
  const filename = fileName ?? solutionFilename(puzzleName, title)
  const backdropRef = useRef<HTMLDivElement>(null)
  const panelRef = useRef<HTMLDivElement>(null)
  const iframeRef = useRef<HTMLIFrameElement>(null)
  const clientRef = useRef<PlayerClient | null>(null)
  const downloadAbort = useRef<AbortController | null>(null)
  const previewAbort = useRef<AbortController | null>(null)
  const [state, setState] = useState<PlayerState | null>(null)
  const [playerLoaded, setPlayerLoaded] = useState(false)
  const [speed, setSpeed] = useState(DEFAULT_PLAYBACK_SPEED)
  const [fallback, setFallback] = useState(!hasSolution || !puzzleId)
  const solutionSource = solutionKey ? `local:${solutionKey}` : `url:${solutionUrl ?? ''}`
  const sourceKey = JSON.stringify([puzzleId, solutionSource])
  const playbackSource = JSON.stringify([sourceKey, url])
  const [recordingSource, setRecordingSource] = useState<string | null>(null)
  const recording = recordingSource === playbackSource
  const showRecording = fallback || recording
  const recordingRef = useRef(false)
  const resumeAfterRecording = useRef(false)
  recordingRef.current = open && recording
  const [reason, setReason] = useState('')
  const [downloadPending, setDownloadPending] = useState(false)
  const [previewPending, setPreviewPending] = useState(false)
  const [actionError, setActionError] = useState('')
  const stateRef = useRef<PlayerState | null>(null)
  const loadAbort = useRef<AbortController | null>(null)
  // The iframe can keep a record loaded while the controls wait for a seek.
  const loadedRecord = useRef<{ source: string; title: string } | null>(null)
  const filenameRef = useRef(filename)
  const puzzleNameRef = useRef(puzzleName)
  const bytesCache = useRef(new Map<string, ArrayBuffer>())
  const bytesCacheSize = useRef(0)
  filenameRef.current = filename
  puzzleNameRef.current = puzzleName
  useEscapeKey(backdropRef, onClose, open)
  usePlayerLayout(backdropRef, panelRef, open, `${commentOpen}|${comment ?? ''}|${title}|${state?.playing}|${state?.victoryCycle}|${state?.analysisStatus}|${reason}|${actionError}|${fallback}|${recording}`)

  const readBytes = useCallback(async (key: string, signal: AbortSignal, load: () => Promise<ArrayBuffer>) => {
    signal.throwIfAborted()
    const cache = bytesCache.current
    const cached = cache.get(key)
    if (cached) return cached
    const bytes = await load()
    signal.throwIfAborted()
    if (bytes.byteLength > 8 * 1024 * 1024 || cache.has(key)) return bytes
    while (cache.size && bytesCacheSize.current + bytes.byteLength > 32 * 1024 * 1024) {
      const oldest = cache.keys().next().value
      if (oldest === undefined) break
      const previous = cache.get(oldest)
      cache.delete(oldest)
      bytesCacheSize.current -= previous?.byteLength ?? 0
    }
    cache.set(key, bytes)
    bytesCacheSize.current += bytes.byteLength
    return bytes
  }, [])

  const readPuzzle = useCallback(async (signal: AbortSignal) => {
    if (!puzzleId) throw new Error('No puzzle is available')
    return readBytes(`puzzle:${puzzleId}`, signal, () => fetchBytes(`/puzzles/${encodeURIComponent(puzzleId)}.puzzle`, signal))
  }, [puzzleId, readBytes])

  const readSolution = useCallback((signal: AbortSignal) => {
    return readBytes(solutionSource, signal, () => loadSolutionBytes(solutionUrl, solutionKey, signal))
  }, [solutionSource, solutionUrl, solutionKey, readBytes])

  const failClient = useCallback((error: Error) => {
    if (isPlayerAbort(error)) return
    setReason(`Real-time player unavailable: ${error.message}`)
    setFallback(true)
    setPlayerLoaded(false)
    loadedRecord.current = null
    loadAbort.current?.abort()
    const client = clientRef.current
    clientRef.current = null
    client?.dispose()
  }, [])

  useEffect(() => {
    // The iframe stays alive, but speed is never remembered across openings
    // or records (and is never read from or written to browser storage).
    setSpeed(DEFAULT_PLAYBACK_SPEED)
    setRecordingSource(null)
    if (!open) return
    if (!hasSolution || !puzzleId) {
      if (stateRef.current?.ready) void clientRef.current?.pause().catch(() => {})
      setFallback(true)
      setReason('')
      setState(null)
      stateRef.current = null
      setPlayerLoaded(false)
      loadedRecord.current = null
      return
    }
    const controller = new AbortController()
    loadAbort.current = controller
    const { signal } = controller
    const loadPlayer = async () => {
      setActionError('')
      setReason('')
      setFallback(false)
      setPlayerLoaded(false)
      let client = clientRef.current
      if (!client) {
        const configuredUrl = playerUrl ?? await fetchPlayerUrl(signal)
        signal.throwIfAborted()
        const iframe = iframeRef.current
        if (!iframe) throw new Error('Player iframe is unavailable.')
        let created: PlayerClient | null = null
        created = createPlayerClient(iframe, {
          url: configuredUrl,
          onState: (value) => {
            stateRef.current = value
            setState(value)
          },
          onError: (error) => {
            if (clientRef.current === created) failClient(error)
          },
        })
        clientRef.current = created
        client = created
      }
      signal.throwIfAborted()
      let record = loadedRecord.current
      if (record?.source === sourceKey) {
        await client.seek(0)
      } else {
        loadedRecord.current = null
        setState(null)
        stateRef.current = null
        const [puzzle, solution] = await Promise.all([readPuzzle(signal), readSolution(signal)])
        signal.throwIfAborted()
        record = { source: sourceKey, title: puzzleNameRef.current || '' }
        await client.load({
          puzzle: { name: `${puzzleId}.puzzle`, bytes: puzzle },
          solution: { name: filenameRef.current, bytes: solution },
          title: record.title,
          autoplay: false,
          signal,
        })
      }
      signal.throwIfAborted()
      await client.setSpeed(DEFAULT_PLAYBACK_SPEED)
      signal.throwIfAborted()
      // A mode switch during loading must not start hidden simulator playback.
      if (!recordingRef.current) await client.play()
      signal.throwIfAborted()
      loadedRecord.current = record
      setPlayerLoaded(true)
    }
    loadPlayer().catch((error) => {
      if (signal.aborted || isPlayerAbort(error)) return
      failClient(error instanceof Error ? error : new Error(String(error)))
    })
    return () => {
      controller.abort()
      if (loadAbort.current === controller) loadAbort.current = null
    }
  }, [open, playerUrl, sourceKey, hasSolution, puzzleId, readPuzzle, readSolution, failClient, url])

  useEffect(() => {
    if (!open || !playerLoaded) return
    const client = clientRef.current
    const record = loadedRecord.current
    const next = puzzleName || ''
    if (!client || !record || record.title === next) return
    record.title = next
    void client.setTitle(next).catch((error: Error) => {
      if (!isPlayerAbort(error)) setActionError(error.message)
    })
  }, [open, playerLoaded, puzzleName])

  // Keep the player alive, but scope downloads/popups to the open record.
  // Aborted completions must not overwrite the next record's action state.
  useEffect(() => {
    setDownloadPending(false)
    setPreviewPending(false)
    setActionError('')
    return () => {
      downloadAbort.current?.abort()
      previewAbort.current?.abort()
      downloadAbort.current = null
      previewAbort.current = null
    }
  }, [open, puzzleId, solutionUrl, solutionKey])

  useEffect(() => {
    if (open) return
    loadAbort.current?.abort()
    if (stateRef.current?.ready) void clientRef.current?.pause().catch(() => {})
  }, [open])

  useEffect(() => () => {
    loadAbort.current?.abort()
    clientRef.current?.dispose()
    clientRef.current = null
  }, [])

  const command = (action: (client: PlayerClient) => Promise<unknown>) => {
    const client = clientRef.current
    if (!client) return
    setActionError('')
    action(client).catch((error: Error) => {
      if (clientRef.current === client && !isPlayerAbort(error)) setActionError(error.message)
    })
  }

  const toggleRecording = () => {
    recordingRef.current = !recording
    setRecordingSource(recording ? null : playbackSource)
    if (recording) {
      if (playerLoaded && resumeAfterRecording.current) command((client) => client.play())
    } else {
      resumeAfterRecording.current = !playerLoaded || !!stateRef.current?.playing
      if (stateRef.current?.ready) command((client) => client.pause())
    }
  }

  const downloadSolution = async () => {
    if (!open || !hasSolution || downloadPending || previewPending) return
    const controller = new AbortController()
    downloadAbort.current = controller
    setActionError('')
    setDownloadPending(true)
    try {
      const bytes = await readSolution(controller.signal)
      if (controller.signal.aborted) return
      const objectUrl = URL.createObjectURL(new Blob([bytes]))
      const anchor = document.createElement('a')
      anchor.href = objectUrl
      anchor.download = filename
      anchor.click()
      setTimeout(() => URL.revokeObjectURL(objectUrl), 10000)
    } catch (error) {
      if (!controller.signal.aborted) {
        setActionError(`Download failed: ${error instanceof Error ? error.message : String(error)}`)
      }
    } finally {
      if (!controller.signal.aborted) setDownloadPending(false)
      if (downloadAbort.current === controller) downloadAbort.current = null
    }
  }

  const openReplay = async () => {
    if (!open || !hasSolution || !puzzleId || downloadPending || previewPending) return
    setActionError('')
    const child = window.open(REPLAY_VIEWER_URL, '_blank')
    if (!child) {
      setActionError('Could not open the replay viewer popup — try a standard browser (Chrome/Edge/Firefox).')
      return
    }
    // Keep the opener link: the viewer's on_init only registers the load
    // listener and sends "Hello" when window.opener is set.
    const controller = new AbortController()
    previewAbort.current = controller
    setPreviewPending(true)
    const { promise: hello, resolve: resolveHello, reject: rejectHello } = Promise.withResolvers<void>()
    const onMessage = (event: MessageEvent) => {
      if (event.source === child && event.origin === REPLAY_VIEWER_ORIGIN && event.data === 'Hello') resolveHello()
    }
    const onAbort = () => rejectHello(new DOMException('Preview cancelled.', 'AbortError'))
    const timer = setTimeout(() => rejectHello(new Error('Replay viewer did not accept the solution — try a standard browser.')), REPLAY_HANDSHAKE_TIMEOUT_MS)
    window.addEventListener('message', onMessage)
    controller.signal.addEventListener('abort', onAbort, { once: true })
    try {
      const [, puzzle, solution] = await Promise.all([
        hello,
        readPuzzle(controller.signal),
        readSolution(controller.signal),
      ])
      controller.signal.throwIfAborted()
      if (child.closed) throw new Error('The replay viewer window was closed.')
      child.postMessage({ command: 'load', puzzle: new Uint8Array(puzzle), solution: new Uint8Array(solution) }, REPLAY_VIEWER_ORIGIN)
    } catch (error) {
      if (!controller.signal.aborted) {
        setActionError(`Failed to load solution: ${error instanceof Error ? error.message : String(error)}`)
      }
    } finally {
      clearTimeout(timer)
      window.removeEventListener('message', onMessage)
      controller.signal.removeEventListener('abort', onAbort)
      if (!controller.signal.aborted) setPreviewPending(false)
      if (previewAbort.current === controller) previewAbort.current = null
      controller.abort()
    }
  }

  // Rewinds/seeks are busy too; keep the last frame visible after the initial load.
  const loading = !showRecording && !playerLoaded
  const switchLabel = recording ? 'Switch to real-time playback' : 'Switch to GIF / video'
  const controlsDisabled = !open || showRecording || !playerLoaded || !state?.ready || state.busy || !!state.stepping
  const stateText = state?.collision ? 'Collision — playback stopped'
    : state?.analysisStatus === 'pending' ? 'Analyzing playback loop…'
    : state?.victoryCycle == null ? `${state?.playing ? 'Playing' : 'Paused'} — completion not reached`
    : `Completed at cycle ${state.victoryCycle}`
  const statusText = actionError || (showRecording
    ? reason || (url ? 'Showing recorded GIF / video' : 'No recorded replay available')
    : loading ? 'Loading solution…' : stateText)
  const renderSolutionActions = (inactive: boolean) => hasSolution && <>
    <button type="button" className="gif-viewer-btn" onClick={downloadSolution} disabled={inactive || downloadPending || previewPending}>
      {downloadPending ? 'Downloading…' : 'Download'}
    </button>
    <button type="button" className="gif-viewer-btn" onClick={openReplay} disabled={inactive || downloadPending || previewPending || !puzzleId} title="Open the solution replay in the omclone viewer">
      {previewPending ? 'Loading viewer…' : 'Preview'}
    </button>
  </>
  const footerStatus = (
    <span className={`solution-player-status${actionError ? ' solution-player-status--error' : ''}`} role="status" title={statusText}>
      {statusText}
    </span>
  )

  return (
    <div ref={backdropRef} className="gif-viewer-backdrop solution-player-backdrop" hidden={!open} onClick={onClose}>
      <div ref={panelRef} className="gif-viewer-panel solution-player-panel" role="dialog" aria-modal="true" aria-label={title} onClick={(event) => event.stopPropagation()}>
        <div className="gif-viewer-header">
          <div className="gif-viewer-heading">
            <div className="gif-viewer-title">{title}</div>
            {comment?.trim() ? (
              <button
                type="button"
                className="solution-player-comment"
                aria-expanded={commentOpen}
                onClick={() => setCommentOpen(v => !v)}
              >
                <ChevronRight size={14} aria-hidden="true" />
                <Text
                  type="supporting"
                  maxLines={commentOpen ? undefined : 1}
                  className={commentOpen ? 'solution-player-comment-full' : 'solution-player-comment-preview'}
                >{comment}</Text>
              </button>
            ) : null}
          </div>
          <button type="button" className="gif-viewer-close" onClick={onClose} aria-label="Close">
            <X size={16} aria-hidden="true" />
          </button>
        </div>
        <div className="solution-player-body">
          <iframe ref={iframeRef} title={`${title} — real-time solution`} className="solution-player-iframe" hidden={showRecording} sandbox="allow-scripts allow-same-origin" />
          {loading && (
            <div className="gif-viewer-loading" role="status">
              <div className="gif-viewer-spinner" aria-hidden="true" />
              <span>Loading real-time player…</span>
            </div>
          )}
          {open && showRecording && (url ? <RecordedMedia key={url} url={url} title={title} /> : (
            <div className="gif-viewer-error" role="alert">{reason || 'No recorded replay is available for this solution.'}</div>
          ))}
          {url && hasSolution && puzzleId && !fallback && (
            <button
              type="button"
              className="solution-player-mode-toggle"
              aria-label={switchLabel}
              title={switchLabel}
              aria-pressed={recording}
              onClick={(event) => {
                if (event.detail > 0) event.currentTarget.blur()
                toggleRecording()
              }}
            >
              <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                {recording ? <>
                  <rect x="5" y="5" width="14" height="14" rx="2" />
                  <path d="M9 2v3m6-3v3M9 19v3m6-3v3M2 9h3m-3 6h3M19 9h3m-3 6h3" />
                </> : <>
                  <rect x="3" y="3" width="18" height="18" rx="2" />
                  <path d="M7 3v18M17 3v18M3 8h4m10 0h4M3 16h4m10 0h4" />
                </>}
                <path d="m10 9 4 3-4 3Z" fill="currentColor" stroke="none" />
              </svg>
            </button>
          )}
        </div>
        <div className="gif-viewer-footer solution-player-footer">
          {!fallback && (
            <div className="solution-player-footer-layout solution-player-footer-layout--live" aria-hidden={showRecording} inert={showRecording}>
              <button type="button" className="gif-viewer-btn" disabled={controlsDisabled} onClick={() => command((client) => client.step(-1))} aria-label="Previous cycle">←</button>
              <button type="button" className="gif-viewer-btn solution-player-play" disabled={controlsDisabled || !!state?.collision} onClick={() => command((client) => state?.playing ? client.pause() : client.play())}>
                <span>{state?.playing ? 'Pause' : 'Play'}</span>
              </button>
              <button type="button" className="gif-viewer-btn" disabled={controlsDisabled || !!state?.collision} onClick={() => command((client) => client.step(1))} aria-label="Next cycle">→</button>
              <PlaybackSpeedControl
                key={`${open}:${puzzleId}:${solutionKey ?? solutionUrl}`}
                value={speed}
                disabled={controlsDisabled}
                onChange={(next) => {
                  setSpeed(next)
                  command((client) => client.setSpeed(next))
                }}
              />
              {renderSolutionActions(showRecording)}
            </div>
          )}
          <div className="solution-player-footer-layout solution-player-footer-layout--recorded" aria-hidden={!showRecording} inert={!showRecording}>
            {renderSolutionActions(!showRecording)}
          </div>
          {footerStatus}
        </div>
      </div>
    </div>
  )
}

function RecordedMedia({ url, title }: { url: string; title: string }) {
  const imgRef = useRef<HTMLImageElement | null>(null)
  const [status, setStatus] = useState<MediaStatus>('loading')
  const isVideo = /\.(mp4|webm|mov|m4v)(\?|$)/i.test(url)

  // Reveal GIFs as soon as the first frame decodes, without waiting for the full file.
  useEffect(() => {
    if (isVideo || status === 'error') return
    const timer = setInterval(() => {
      if (imgRef.current && imgRef.current.naturalWidth > 0) {
        clearInterval(timer)
        setStatus((value) => value === 'loading' ? 'streaming' : value)
      }
    }, 100)
    return () => clearInterval(timer)
  }, [isVideo, status])

  const attachMediaRef = (node: HTMLImageElement | HTMLVideoElement | null) => {
    if (!node) return
    if (node instanceof HTMLImageElement) {
      if (node.complete && node.naturalWidth > 0) setStatus('loaded')
    } else if (node.readyState >= 2) {
      setStatus('loaded')
    }
  }
  const mediaClassName = status === 'streaming' || status === 'loaded'
    ? 'gif-viewer-img' : 'gif-viewer-img gif-viewer-img--pending'

  return <>
    {status === 'loading' && (
      <div className="gif-viewer-loading" role="status">
        <div className="gif-viewer-spinner" aria-hidden="true" />
        <span>Loading recording…</span>
      </div>
    )}
    {status === 'error' && <div className="gif-viewer-error" role="alert">Failed to load recording</div>}
    {isVideo ? (
      <video ref={attachMediaRef} className={mediaClassName} width={826} height={647} src={url} autoPlay loop muted playsInline onLoadedData={() => setStatus('loaded')} onError={() => setStatus('error')} />
    ) : (
      <img ref={(node) => { imgRef.current = node; attachMediaRef(node) }} className={mediaClassName} width={826} height={647} src={url} alt={title} onLoad={() => setStatus('loaded')} onError={() => setStatus('error')} />
    )}
  </>
}
