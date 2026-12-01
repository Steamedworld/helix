import { useCallback, useEffect, useRef, useState, type ReactNode, type KeyboardEvent as ReactKeyboardEvent, type MutableRefObject } from 'react'
import type { QualityPreference, TrackOption } from '../../api/playbackEngine'

/**
 * HelixPlayer — the single player surface for local and Trusted Home media.
 *
 * Responsibilities:
 *   - one absolute timeline even when a conversion stream restarts at an offset
 *   - resume that is applied before any progress can be written
 *   - progress callbacks gated on real playback (never on page open or on a failed start)
 *   - buffering / reconnecting / calm error states with recovery
 *   - accessible controls: keyboard, labelled buttons, menus, fullscreen, touch targets
 *
 * Network, decisions and persistence stay with the parent: the player only reports.
 */

export const SAVE_INTERVAL_MS = 5000
export const COMPLETION_THRESHOLD = 0.9
const MAX_AUTO_RECOVERIES = 2
/** How long a recovery handed to the parent (e.g. a relayed remote stream) may take before playback is treated as failed. */
const RECOVERY_TIMEOUT_MS = 10000

export type ProgressReason = 'tick' | 'pause' | 'ended' | 'seek'

export interface HelixPlayerProps {
  src: string | null
  /** Absolute media time (seconds) at which `src` begins. 0 for direct play. */
  timelineOffset?: number
  seekMode?: 'native' | 'restart'
  durationHint?: number | null
  /** Absolute position to start from once media is ready. */
  resumeAt?: number
  /** Offer "Resume / Start over" before the first play when > 0. */
  resumeChoice?: number | null
  onStartOver?: () => void
  /** Restart-mode seek outside the buffered range: parent supplies a new src at that offset. */
  onRestartAt?: (absoluteSeconds: number) => void
  /** Recoverable failure: parent should re-establish the source near `absoluteSeconds`. */
  onRecover?: (absoluteSeconds: number) => void
  /** Playback failed for good (automatic reconnects used up). The host may offer another copy. */
  onFatalError?: (absoluteSeconds: number) => void
  onProgress?: (absoluteSeconds: number, durationSeconds: number | null, completed: boolean, reason: ProgressReason) => void
  onPlayStateChange?: (state: 'playing' | 'paused' | 'stopped' | 'error') => void
  onEnded?: () => void

  audioTracks?: TrackOption[]
  selectedAudio?: number | null
  onSelectAudio?: (typeIndex: number) => void
  subtitleTracks?: TrackOption[]
  subtitle?: { id: string; url: string; label: string } | null
  /** A picture-based subtitle drawn into the video by Helix (shown as selected, not as a text track). */
  burnedSubtitleId?: string | null
  onSelectSubtitle?: (id: string | 'off') => void
  qualityOptions?: QualityPreference[]
  quality?: QualityPreference
  onSelectQuality?: (q: QualityPreference) => void

  /** Plain-language explanation of how this stream is delivered. */
  explanation?: string | null
  /** Parent-level notice (e.g. busy server, unsupported subtitle). */
  notice?: string | null
  /** Hard error the parent knows about before playback (e.g. unsupported format). */
  errorMessage?: string | null
  footer?: ReactNode
  title?: string
  /** Receives the live absolute position (for parents that re-request streams). */
  positionRef?: MutableRefObject<number>
  /** CORS mode for the element; needed for cross-origin subtitle tracks. Unset by default. */
  crossOrigin?: 'anonymous' | 'use-credentials'
}

export function formatClock(seconds: number | null | undefined): string {
  if (seconds === null || seconds === undefined || !Number.isFinite(seconds) || seconds < 0) return '0:00'
  const s = Math.floor(seconds)
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  const sec = s % 60
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}` : `${m}:${String(sec).padStart(2, '0')}`
}

function mediaErrorMessage(code: number | undefined): string {
  switch (code) {
    case 2: return 'The connection to this Home was interrupted.'
    case 3: return 'This browser could not decode the video.'
    case 4: return 'This browser cannot play this format.'
    default: return 'Playback stopped unexpectedly.'
  }
}

const QUALITY_LABELS: Record<QualityPreference, string> = {
  original: 'Original', '2160p': '4K', '1080p': '1080p', '720p': '720p', '480p': '480p',
}

type MenuKind = 'audio' | 'subtitles' | 'quality' | 'info' | null

export function HelixPlayer(props: HelixPlayerProps) {
  const {
    src, timelineOffset = 0, seekMode = 'native', durationHint = null, resumeAt = 0, resumeChoice = null,
    onStartOver, onRestartAt, onRecover, onFatalError, onProgress, onPlayStateChange, onEnded,
    audioTracks = [], selectedAudio = null, onSelectAudio,
    subtitleTracks = [], subtitle = null, burnedSubtitleId = null, onSelectSubtitle,
    qualityOptions = [], quality = 'original', onSelectQuality,
    explanation, notice, errorMessage, footer, title, crossOrigin, positionRef,
  } = props

  const containerRef = useRef<HTMLDivElement>(null)
  const videoRef = useRef<HTMLVideoElement>(null)

  // Absolute position we still need to apply to the element (resume / restart / refresh).
  const desiredAbsRef = useRef<number | null>(resumeAt > 0 ? resumeAt : null)
  // True once real playback has started at the intended position. Progress is never
  // reported before this — a page open or a failed start cannot move saved progress.
  const startedRef = useRef(false)
  // Saves are suspended across source swaps until the new stream is actually playing.
  const savesSuspendedRef = useRef(true)
  const lastSaveRef = useRef(0)
  const lastAbsRef = useRef(resumeAt)
  const wasPlayingRef = useRef(false)
  const recoveriesRef = useRef(0)
  const recoveryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const appliedSrcRef = useRef<string | null>(null)
  const hideTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  const [playing, setPlaying] = useState(false)
  const [buffering, setBuffering] = useState(false)
  const [reconnecting, setReconnecting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [absTime, setAbsTime] = useState(resumeAt)
  const [elementDuration, setElementDuration] = useState<number | null>(null)
  const [volume, setVolume] = useState(1)
  const [muted, setMuted] = useState(false)
  const [menu, setMenu] = useState<MenuKind>(null)
  const [fullscreen, setFullscreen] = useState(false)
  const [controlsVisible, setControlsVisible] = useState(true)
  const [choicePending, setChoicePending] = useState(!!resumeChoice && resumeChoice > 0)
  const [announce, setAnnounce] = useState('')

  useEffect(() => {
    if (positionRef) positionRef.current = absTime
  }, [absTime, positionRef])

  const duration = durationHint && durationHint > 0
    ? durationHint
    : elementDuration && Number.isFinite(elementDuration) ? elementDuration + timelineOffset : null

  // ── Source changes ────────────────────────────────────────────────────────
  useEffect(() => {
    const video = videoRef.current
    if (!video || !src || src === appliedSrcRef.current) return
    const first = appliedSrcRef.current === null
    if (!first) {
      // Keep the viewer's place across a refreshed URL or a restart at a new offset.
      if (desiredAbsRef.current === null) desiredAbsRef.current = lastAbsRef.current
      wasPlayingRef.current = wasPlayingRef.current || !video.paused
    }
    appliedSrcRef.current = src
    savesSuspendedRef.current = true
    setError(null)
    if (!first) {
      video.src = src
      video.load()
    }
  }, [src])

  const absoluteNow = useCallback(() => {
    const v = videoRef.current
    return v ? timelineOffset + (v.currentTime || 0) : lastAbsRef.current
  }, [timelineOffset])

  const report = useCallback((reason: ProgressReason, force = false) => {
    if (!onProgress || !startedRef.current || savesSuspendedRef.current) return
    const now = Date.now()
    if (!force && now - lastSaveRef.current < SAVE_INTERVAL_MS) return
    lastSaveRef.current = now
    const abs = absoluteNow()
    const completed = reason === 'ended' || (duration !== null && duration > 0 && abs / duration >= COMPLETION_THRESHOLD)
    onProgress(abs, duration, completed, reason)
  }, [onProgress, absoluteNow, duration])

  // ── Element events ────────────────────────────────────────────────────────
  const handleLoadedMetadata = useCallback(() => {
    const v = videoRef.current
    if (!v) return
    setElementDuration(Number.isFinite(v.duration) ? v.duration : null)
    const desired = desiredAbsRef.current
    if (desired !== null) {
      const local = desired - timelineOffset
      if (local > 0.25 && (!Number.isFinite(v.duration) || local < v.duration)) {
        v.currentTime = local
      } else {
        desiredAbsRef.current = null
      }
    }
    if (wasPlayingRef.current) {
      v.play().catch(() => { /* autoplay policy — controls remain available */ })
    }
  }, [timelineOffset])

  const handleSeeked = useCallback(() => {
    const v = videoRef.current
    if (!v) return
    desiredAbsRef.current = null
    lastAbsRef.current = timelineOffset + v.currentTime
    setAbsTime(lastAbsRef.current)
  }, [timelineOffset])

  const handlePlaying = useCallback(() => {
    setPlaying(true)
    setBuffering(false)
    setReconnecting(false)
    if (recoveryTimerRef.current) { clearTimeout(recoveryTimerRef.current); recoveryTimerRef.current = null }
    recoveriesRef.current = 0
    wasPlayingRef.current = true
    if (desiredAbsRef.current === null) {
      startedRef.current = true
      savesSuspendedRef.current = false
    }
    onPlayStateChange?.('playing')
  }, [onPlayStateChange])

  const handleTimeUpdate = useCallback(() => {
    const v = videoRef.current
    if (!v) return
    const abs = timelineOffset + v.currentTime
    if (desiredAbsRef.current === null && !v.paused && !startedRef.current && v.currentTime > 0) {
      startedRef.current = true
      savesSuspendedRef.current = false
    }
    if (desiredAbsRef.current === null) {
      lastAbsRef.current = abs
      setAbsTime(abs)
    }
    report('tick')
  }, [timelineOffset, report])

  const handlePause = useCallback(() => {
    const v = videoRef.current
    setPlaying(false)
    if (v && !v.ended) {
      wasPlayingRef.current = false
      report('pause', true)
      onPlayStateChange?.('paused')
    }
  }, [report, onPlayStateChange])

  const handleEnded = useCallback(() => {
    setPlaying(false)
    wasPlayingRef.current = false
    report('ended', true)
    onPlayStateChange?.('stopped')
    onEnded?.()
  }, [report, onPlayStateChange, onEnded])

  const handleError = useCallback(() => {
    const v = videoRef.current
    const code = v?.error?.code
    setPlaying(false)
    setBuffering(false)
    savesSuspendedRef.current = true
    if (recoveriesRef.current < MAX_AUTO_RECOVERIES && code !== 4) {
      recoveriesRef.current += 1
      setReconnecting(true)
      desiredAbsRef.current = lastAbsRef.current
      if (onRecover) {
        onRecover(lastAbsRef.current)
        // A parent-handled recovery does not necessarily reload the media element, so no further error event may follow.
        // Without a deadline the viewer would sit on "Reconnecting…" forever and never be offered another copy.
        if (recoveryTimerRef.current) clearTimeout(recoveryTimerRef.current)
        recoveryTimerRef.current = setTimeout(() => {
          recoveryTimerRef.current = null
          setReconnecting(false)
          setError(mediaErrorMessage(code))
          onPlayStateChange?.('error')
          onFatalError?.(lastAbsRef.current)
        }, RECOVERY_TIMEOUT_MS)
      } else if (v) { v.load() }
      return
    }
    setReconnecting(false)
    setError(mediaErrorMessage(code))
    onPlayStateChange?.('error')
    onFatalError?.(lastAbsRef.current)
  }, [onRecover, onFatalError, onPlayStateChange])

  useEffect(() => () => { if (recoveryTimerRef.current) clearTimeout(recoveryTimerRef.current) }, [])

  // ── Commands ──────────────────────────────────────────────────────────────
  const play = useCallback(() => {
    const v = videoRef.current
    if (!v) return
    setChoicePending(false)
    v.play().catch(() => { /* gesture policy */ })
  }, [])

  const togglePlay = useCallback(() => {
    const v = videoRef.current
    if (!v) return
    if (v.paused) play()
    else v.pause()
  }, [play])

  const seekTo = useCallback((target: number) => {
    const v = videoRef.current
    if (!v) return
    const max = duration ?? Number.POSITIVE_INFINITY
    const abs = Math.max(0, Math.min(target, Math.max(0, max - 0.5)))
    lastAbsRef.current = abs
    setAbsTime(abs)
    setAnnounce(`Position ${formatClock(abs)}`)
    if (seekMode === 'native') {
      v.currentTime = abs
      return
    }
    const local = abs - timelineOffset
    let bufferedEnd = 0
    for (let i = 0; i < v.buffered.length; i++) bufferedEnd = Math.max(bufferedEnd, v.buffered.end(i))
    if (local >= 0 && local <= bufferedEnd) {
      v.currentTime = local
    } else if (onRestartAt) {
      wasPlayingRef.current = !v.paused
      desiredAbsRef.current = abs
      onRestartAt(abs)
    }
  }, [duration, seekMode, timelineOffset, onRestartAt])

  const skip = useCallback((delta: number) => seekTo(absoluteNow() + delta), [seekTo, absoluteNow])

  // Resume choice: move to the saved position first, then play. Progress stays gated
  // until playback is actually running there, so a failed start records nothing.
  const resumeFrom = useCallback((abs: number) => {
    setChoicePending(false)
    wasPlayingRef.current = true
    if (abs > 0) seekTo(abs)
    const v = videoRef.current
    if (v && (seekMode === 'native' || abs <= 0)) {
      if (abs > 0) desiredAbsRef.current = abs
      v.play().catch(() => {})
    }
  }, [seekTo, seekMode])

  const setVol = useCallback((next: number) => {
    const v = videoRef.current
    const clamped = Math.max(0, Math.min(1, next))
    setVolume(clamped)
    if (v) {
      v.volume = clamped
      if (clamped > 0 && v.muted) { v.muted = false; setMuted(false) }
    }
  }, [])

  const toggleMute = useCallback(() => {
    const v = videoRef.current
    if (!v) return
    v.muted = !v.muted
    setMuted(v.muted)
  }, [])

  const toggleFullscreen = useCallback(() => {
    const el = containerRef.current
    const v = videoRef.current as (HTMLVideoElement & { webkitEnterFullscreen?: () => void }) | null
    if (!el) return
    if (document.fullscreenElement) {
      document.exitFullscreen?.().catch(() => {})
    } else if (el.requestFullscreen) {
      el.requestFullscreen().catch(() => {})
    } else if (v?.webkitEnterFullscreen) {
      v.webkitEnterFullscreen()
    }
  }, [])

  useEffect(() => {
    const onChange = () => setFullscreen(!!document.fullscreenElement)
    document.addEventListener('fullscreenchange', onChange)
    return () => document.removeEventListener('fullscreenchange', onChange)
  }, [])

  const toggleCaptions = useCallback(() => {
    if (!onSelectSubtitle) return
    if (subtitle) onSelectSubtitle('off')
    else {
      const first = subtitleTracks.find((t) => t.deliverable || t.burnIn)
      if (first) onSelectSubtitle(first.id)
    }
  }, [onSelectSubtitle, subtitle, subtitleTracks])

  const retry = useCallback(() => {
    if (recoveryTimerRef.current) { clearTimeout(recoveryTimerRef.current); recoveryTimerRef.current = null }
    recoveriesRef.current = 0
    setError(null)
    setReconnecting(true)
    desiredAbsRef.current = lastAbsRef.current
    wasPlayingRef.current = true
    if (onRecover) onRecover(lastAbsRef.current)
    else videoRef.current?.load()
  }, [onRecover])

  // Show subtitles on the element whenever the selected track changes.
  useEffect(() => {
    const v = videoRef.current
    if (!v) return
    for (let i = 0; i < v.textTracks.length; i++) {
      v.textTracks[i].mode = subtitle ? 'showing' : 'disabled'
    }
  }, [subtitle?.url, subtitle])

  // Persist on page hide / unmount (best-effort, still gated on real playback).
  useEffect(() => {
    const onHide = () => report('pause', true)
    window.addEventListener('pagehide', onHide)
    return () => {
      window.removeEventListener('pagehide', onHide)
      report('pause', true)
    }
  }, [report])

  // ── Controls visibility (auto-hide while playing) ────────────────────────
  const poke = useCallback(() => {
    setControlsVisible(true)
    if (hideTimerRef.current) clearTimeout(hideTimerRef.current)
    hideTimerRef.current = setTimeout(() => {
      if (videoRef.current && !videoRef.current.paused) setControlsVisible(false)
    }, 3000)
  }, [])
  useEffect(() => () => { if (hideTimerRef.current) clearTimeout(hideTimerRef.current) }, [])

  const onKeyDown = useCallback((e: ReactKeyboardEvent<HTMLDivElement>) => {
    const tag = (e.target as HTMLElement).tagName
    if (tag === 'INPUT' && (e.target as HTMLInputElement).type === 'range' && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) return
    if (tag === 'BUTTON' && (e.key === ' ' || e.key === 'Enter')) return
    let handled = true
    switch (e.key) {
      case ' ': case 'k': case 'K': togglePlay(); break
      case 'ArrowLeft': skip(-5); break
      case 'ArrowRight': skip(5); break
      case 'j': case 'J': skip(-10); break
      case 'l': case 'L': skip(10); break
      case 'ArrowUp': setVol(volume + 0.1); break
      case 'ArrowDown': setVol(volume - 0.1); break
      case 'm': case 'M': toggleMute(); break
      case 'f': case 'F': toggleFullscreen(); break
      case 'c': case 'C': toggleCaptions(); break
      case 'Escape': if (menu) setMenu(null); else handled = false; break
      default: handled = false
    }
    if (handled) {
      e.preventDefault()
      poke()
    }
  }, [togglePlay, skip, setVol, volume, toggleMute, toggleFullscreen, toggleCaptions, menu, poke])

  const shownError = errorMessage ?? error
  const progressPct = duration ? Math.min(100, (absTime / duration) * 100) : 0
  const showControls = controlsVisible || !playing || menu !== null

  return (
    <div
      ref={containerRef}
      className={`hp ${fullscreen ? 'hp-fullscreen' : ''} ${showControls ? '' : 'hp-idle'}`}
      tabIndex={0}
      role="region"
      aria-label={title ? `Player: ${title}` : 'Media player'}
      onKeyDown={onKeyDown}
      onMouseMove={poke}
      onTouchStart={poke}
      data-testid="helix-player"
    >
      <div className="hp-stage">
        <video
          ref={videoRef}
          src={src ?? undefined}
          className="hp-video"
          playsInline
          preload="metadata"
          crossOrigin={crossOrigin}
          onLoadedMetadata={handleLoadedMetadata}
          onSeeked={handleSeeked}
          onPlaying={handlePlaying}
          onTimeUpdate={handleTimeUpdate}
          onPause={handlePause}
          onEnded={handleEnded}
          onError={handleError}
          onWaiting={() => setBuffering(true)}
          onCanPlay={() => setBuffering(false)}
          onVolumeChange={() => { const v = videoRef.current; if (v) { setMuted(v.muted); setVolume(v.volume) } }}
          onClick={togglePlay}
        >
          {subtitle && (
            <track
              key={`${subtitle.url}|${timelineOffset}`}
              kind="subtitles"
              src={timelineOffset > 0 ? `${subtitle.url}&offset=${timelineOffset.toFixed(3)}` : subtitle.url}
              label={subtitle.label}
              default
            />
          )}
        </video>

        {(buffering || reconnecting) && !shownError && (
          <div className="hp-overlay hp-buffering" role="status" aria-live="polite">
            <span className="hp-spinner" aria-hidden="true" />
            <span>{reconnecting ? 'Reconnecting…' : 'Buffering…'}</span>
          </div>
        )}

        {choicePending && !shownError && (
          <div className="hp-overlay hp-choice">
            <button className="btn btn-primary btn-lg" onClick={() => resumeFrom(resumeChoice ?? 0)} autoFocus>
              ▶ Resume from {formatClock(resumeChoice)}
            </button>
            <button
              className="btn btn-lg"
              onClick={() => {
                desiredAbsRef.current = null
                lastAbsRef.current = 0
                setAbsTime(0)
                const v = videoRef.current
                if (v && seekMode === 'native') v.currentTime = 0
                onStartOver?.()
                if (seekMode === 'native' || timelineOffset === 0) play()
                else setChoicePending(false)
              }}
            >
              Start from the beginning
            </button>
          </div>
        )}

        {!choicePending && !playing && !buffering && !reconnecting && !shownError && src && (
          <button className="hp-bigplay" onClick={play} aria-label="Play">▶</button>
        )}

        {shownError && (
          <div className="hp-overlay hp-error" role="alert">
            <p className="hp-error-title">{shownError}</p>
            <p className="hp-error-hint">Your place has been kept. You can try again, or come back later.</p>
            {!errorMessage && <button className="btn btn-primary" onClick={retry}>Try again</button>}
          </div>
        )}

        <div className={`hp-controls ${showControls ? '' : 'hp-controls-hidden'}`} onClick={(e) => e.stopPropagation()}>
          <input
            type="range"
            className="hp-seek"
            min={0}
            max={duration ?? 0}
            step={1}
            value={Math.min(absTime, duration ?? absTime)}
            onChange={(e) => seekTo(Number(e.target.value))}
            aria-label="Seek"
            aria-valuetext={`${formatClock(absTime)} of ${formatClock(duration)}`}
            disabled={!duration}
            style={{ ['--hp-progress' as string]: `${progressPct}%` }}
          />
          <div className="hp-row">
            <button className="hp-btn" onClick={togglePlay} aria-label={playing ? 'Pause' : 'Play'} title={playing ? 'Pause (k)' : 'Play (k)'}>
              {playing ? '❚❚' : '▶'}
            </button>
            <button className="hp-btn" onClick={() => skip(-10)} aria-label="Back 10 seconds" title="Back 10 s (j)">↺10</button>
            <button className="hp-btn" onClick={() => skip(10)} aria-label="Forward 10 seconds" title="Forward 10 s (l)">10↻</button>
            <span className="hp-time mono" aria-hidden="true">{formatClock(absTime)} / {formatClock(duration)}</span>
            <span className="hp-spacer" />
            <button className="hp-btn" onClick={toggleMute} aria-label={muted ? 'Unmute' : 'Mute'} title="Mute (m)">{muted || volume === 0 ? '🔇' : '🔊'}</button>
            <input
              type="range" className="hp-volume" min={0} max={1} step={0.05} value={muted ? 0 : volume}
              onChange={(e) => setVol(Number(e.target.value))} aria-label="Volume"
            />
            {subtitleTracks.length > 0 && onSelectSubtitle && (
              <MenuButton label="Subtitles" short="CC" active={!!subtitle || !!burnedSubtitleId} open={menu === 'subtitles'} onToggle={() => setMenu(menu === 'subtitles' ? null : 'subtitles')}>
                <MenuItem checked={!subtitle && !burnedSubtitleId} onSelect={() => { onSelectSubtitle('off'); setMenu(null) }}>Off</MenuItem>
                {subtitleTracks.map((t) => (
                  <MenuItem key={t.id} checked={subtitle?.id === t.id || burnedSubtitleId === t.id} disabled={!t.deliverable && !t.burnIn}
                    onSelect={() => { onSelectSubtitle(t.id); setMenu(null) }}
                    hint={t.deliverable ? undefined : t.burnIn ? 'Drawn into the video' : 'Not supported in the browser'}>
                    {t.label}
                  </MenuItem>
                ))}
              </MenuButton>
            )}
            {audioTracks.length > 1 && onSelectAudio && (
              <MenuButton label="Audio track" short="Audio" open={menu === 'audio'} onToggle={() => setMenu(menu === 'audio' ? null : 'audio')}>
                {audioTracks.map((t) => (
                  <MenuItem key={t.id} checked={selectedAudio === t.typeIndex} onSelect={() => { onSelectAudio(t.typeIndex); setMenu(null) }}>
                    {t.label}
                  </MenuItem>
                ))}
              </MenuButton>
            )}
            {qualityOptions.length > 1 && onSelectQuality && (
              <MenuButton label="Quality" short={QUALITY_LABELS[quality]} open={menu === 'quality'} onToggle={() => setMenu(menu === 'quality' ? null : 'quality')}>
                {qualityOptions.map((q) => (
                  <MenuItem key={q} checked={quality === q} onSelect={() => { onSelectQuality(q); setMenu(null) }}>{QUALITY_LABELS[q]}</MenuItem>
                ))}
              </MenuButton>
            )}
            {explanation && (
              <MenuButton label="Playback info" short="ⓘ" open={menu === 'info'} onToggle={() => setMenu(menu === 'info' ? null : 'info')}>
                <div className="hp-info" role="none">{explanation}</div>
              </MenuButton>
            )}
            <button className="hp-btn" onClick={toggleFullscreen} aria-label={fullscreen ? 'Exit full screen' : 'Full screen'} title="Full screen (f)">{fullscreen ? '⤡' : '⤢'}</button>
          </div>
        </div>
      </div>
      <span className="sr-only" aria-live="polite">{announce}</span>
      {notice && <p className="hp-notice">{notice}</p>}
      {footer}
    </div>
  )
}

function MenuButton({ label, short, open, active, onToggle, children }: {
  label: string; short: string; open: boolean; active?: boolean; onToggle: () => void; children: ReactNode
}) {
  return (
    <span className="hp-menu-wrap">
      <button
        className={`hp-btn hp-btn-text ${active ? 'hp-btn-active' : ''}`}
        onClick={onToggle}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={label}
        title={label}
      >
        {short}
      </button>
      {open && <div className="hp-menu" role="menu" aria-label={label}>{children}</div>}
    </span>
  )
}

function MenuItem({ checked, disabled, hint, onSelect, children }: {
  checked: boolean; disabled?: boolean; hint?: string; onSelect: () => void; children: ReactNode
}) {
  return (
    <button role="menuitemradio" aria-checked={checked} disabled={disabled} className="hp-menu-item" onClick={onSelect} title={hint}>
      <span className="hp-check" aria-hidden="true">{checked ? '✓' : ''}</span>
      <span>{children}</span>
      {hint && <span className="hp-menu-hint">{hint}</span>}
    </button>
  )
}
