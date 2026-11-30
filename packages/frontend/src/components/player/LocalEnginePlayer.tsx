import { useCallback, useEffect, useRef, useState } from 'react'
import { HelixPlayer, type ProgressReason } from './HelixPlayer'
import { FailoverPrompt } from '../library/FailoverPrompt'
import {
  requestPlaybackDecision, updateViewerPreferences,
  type LocalPlaybackDecision, type QualityPreference,
} from '../../api/playbackEngine'
import { createPlaybackSession, updatePlaybackSession } from '../../api/playback'
import { upsertWatchState } from '../../api/watchstate'
import { detectClientProfile } from '../../services/clientCapabilities'
import type { WatchState } from '@helix/shared'

/**
 * Local playback controller: asks the server's decision engine how to deliver this
 * item to this browser, then drives HelixPlayer. Track, quality and seek changes that
 * need a different stream re-request a decision at the current position.
 */

const QUALITY_LADDER: QualityPreference[] = ['original', '2160p', '1080p', '720p', '480p']

export function qualityOptionsFor(sourceHeight: number | null): QualityPreference[] {
  if (!sourceHeight) return ['original']
  return QUALITY_LADDER.filter((q) => q === 'original' || Number(q.replace('p', '')) < sourceHeight - 8)
}

export interface LocalEnginePlayerProps {
  mediaItemId: string
  title?: string
  resumePosition: number
  /** Show a Resume / Start over choice instead of resuming silently. */
  askToResume?: boolean
  onProgressSaved: (ws: WatchState) => void
  onEnded?: () => void
  /** Legacy direct URL used if the decision API is unreachable. */
  fallbackStreamUrl?: string | null
}

interface Selection {
  audioTrack: number | null
  subtitleTrack: string | 'off' | null
  quality: QualityPreference | null
}

export function LocalEnginePlayer({ mediaItemId, title, resumePosition, askToResume = true, onProgressSaved, onEnded, fallbackStreamUrl }: LocalEnginePlayerProps) {
  const [decision, setDecision] = useState<LocalPlaybackDecision | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [fatalAt, setFatalAt] = useState<number | null>(null)
  const [selectedSubtitle, setSelectedSubtitle] = useState<string | 'off' | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const selectionRef = useRef<Selection>({ audioTrack: null, subtitleTrack: null, quality: null })
  const positionRef = useRef(resumePosition)
  const sessionIdRef = useRef<string | null>(null)
  const requestSeq = useRef(0)

  const load = useCallback(async (startSeconds: number) => {
    const seq = ++requestSeq.current
    const sel = selectionRef.current
    const res = await requestPlaybackDecision(mediaItemId, {
      client: detectClientProfile(),
      audioTrack: sel.audioTrack,
      subtitleTrack: sel.subtitleTrack,
      quality: sel.quality,
      startSeconds,
    })
    if (seq !== requestSeq.current) return
    if (!res.ok || !res.data.local) {
      if (fallbackStreamUrl) {
        setDecision({
          local: true, fileId: '', versionId: '', strategy: 'direct_play', reasons: ['not_probed'], explanation: 'Playing the original file.',
          streamUrl: fallbackStreamUrl, seekMode: 'native', startSeconds: 0, durationSeconds: null, audioTrack: null,
          audioTracks: [], subtitleTracks: [], subtitle: null, subtitleNotice: null, quality: 'original', targetHeight: null, sourceHeight: null,
        })
      } else {
        setLoadError('Helix could not prepare playback. Check your connection and try again.')
      }
      return
    }
    setLoadError(null)
    setFatalAt(null)
    setDecision(res.data)
    if (res.data.subtitleNotice === 'subtitle_format_unsupported') {
      setNotice('The selected subtitles are image-based and cannot be shown in the browser.')
    }
  }, [mediaItemId, fallbackStreamUrl])

  useEffect(() => {
    load(askToResume ? 0 : resumePosition)
    const seq = requestSeq
    return () => {
      seq.current++
      if (sessionIdRef.current) updatePlaybackSession(sessionIdRef.current, { state: 'stopped' })
    }
    // Only the item identity starts a new playback; later changes re-request explicitly.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mediaItemId])

  // Direct-play URLs carry an expiring token: refresh before expiry. Conversion
  // streams are authorised once at request time, so they need no refresh.
  useEffect(() => {
    if (!decision?.refreshAfter || decision.seekMode !== 'native') return
    const delay = new Date(decision.refreshAfter).getTime() - Date.now()
    const t = setTimeout(() => load(positionRef.current), Math.max(delay, 5000))
    return () => clearTimeout(t)
  }, [decision?.refreshAfter, decision?.seekMode, load])

  const handleProgress = useCallback(async (abs: number, dur: number | null, completed: boolean, _reason: ProgressReason) => {
    const res = await upsertWatchState(mediaItemId, {
      position_seconds: abs,
      duration_seconds: dur ?? undefined,
      completed,
    })
    if (res.ok) onProgressSaved(res.data)
  }, [mediaItemId, onProgressSaved])

  const handlePlayState = useCallback((state: 'playing' | 'paused' | 'stopped' | 'error') => {
    if (state === 'playing' && !sessionIdRef.current && decision?.fileId && decision.versionId) {
      // Session is opened on real playback, never on page open.
      sessionIdRef.current = 'pending'
      createPlaybackSession({ media_item_id: mediaItemId, media_version_id: decision.versionId, media_file_id: decision.fileId })
        .then((res) => {
          sessionIdRef.current = res.ok ? res.data.id : null
          if (res.ok) updatePlaybackSession(res.data.id, { state: 'playing' })
        })
      return
    }
    if (sessionIdRef.current && sessionIdRef.current !== 'pending') {
      updatePlaybackSession(sessionIdRef.current, { state })
    }
  }, [decision?.fileId, decision?.versionId, mediaItemId])

  const reselect = useCallback((patch: Partial<Selection>) => {
    selectionRef.current = { ...selectionRef.current, ...patch }
    load(positionRef.current)
  }, [load])

  const handleSelectAudio = useCallback((typeIndex: number) => {
    const track = decision?.audioTracks.find((t) => t.typeIndex === typeIndex)
    if (track?.language) updateViewerPreferences({ audioLanguage: track.language })
    reselect({ audioTrack: typeIndex })
  }, [decision, reselect])

  const handleSelectSubtitle = useCallback((id: string | 'off') => {
    setNotice(null)
    setSelectedSubtitle(id)
    selectionRef.current = { ...selectionRef.current, subtitleTrack: id }
    if (id === 'off') {
      updateViewerPreferences({ subtitleMode: 'off' })
    } else {
      const track = decision?.subtitleTracks.find((t) => t.id === id)
      if (track && !track.isForced && track.language) updateViewerPreferences({ subtitleMode: 'always', subtitleLanguage: track.language })
    }
  }, [decision])

  const handleSelectQuality = useCallback((q: QualityPreference) => {
    updateViewerPreferences({ playbackQuality: q })
    reselect({ quality: q })
  }, [reselect])

  if (loadError) {
    return (
      <div className="hp hp-static" role="alert">
        <div className="hp-overlay hp-error">
          <p className="hp-error-title">{loadError}</p>
          <button className="btn btn-primary" onClick={() => load(positionRef.current)}>Try again</button>
        </div>
      </div>
    )
  }
  if (!decision) {
    return <div className="hp hp-static" aria-busy="true"><div className="hp-overlay hp-buffering"><span className="hp-spinner" aria-hidden="true" /><span>Preparing playback…</span></div></div>
  }

  const subtitle = (() => {
    if (selectedSubtitle === 'off') return null
    if (selectedSubtitle) {
      const t = decision.subtitleTracks.find((x) => x.id === selectedSubtitle)
      return t && t.url ? { id: t.id, url: t.url, label: t.label } : null
    }
    return decision.subtitle ? { id: decision.subtitle.id, url: decision.subtitle.url, label: decision.subtitle.label } : null
  })()

  return (
    <>
    <HelixPlayer
      onFatalError={(abs) => setFatalAt(abs)}
      title={title}
      src={decision.streamUrl}
      timelineOffset={decision.seekMode === 'restart' ? decision.startSeconds : 0}
      seekMode={decision.seekMode}
      durationHint={decision.durationSeconds}
      resumeAt={askToResume ? 0 : resumePosition}
      resumeChoice={askToResume && resumePosition > 5 ? resumePosition : null}
      onStartOver={() => { if (decision.seekMode === 'restart' && decision.startSeconds > 0) load(0) }}
      onRestartAt={(abs) => load(abs)}
      onRecover={(abs) => load(abs)}
      onProgress={handleProgress}
      onPlayStateChange={handlePlayState}
      onEnded={onEnded}
      audioTracks={decision.audioTracks}
      selectedAudio={decision.audioTrack}
      onSelectAudio={handleSelectAudio}
      subtitleTracks={decision.subtitleTracks}
      subtitle={subtitle}
      burnedSubtitleId={decision.burnedSubtitle?.id ?? null}
      onSelectSubtitle={handleSelectSubtitle}
      qualityOptions={qualityOptionsFor(decision.sourceHeight)}
      quality={decision.quality}
      onSelectQuality={handleSelectQuality}
      explanation={decision.explanation}
      notice={notice}
      errorMessage={decision.strategy === 'unsupported' ? decision.explanation : null}
      positionRef={positionRef}
      crossOrigin={decision.subtitleTracks.length > 0 ? 'anonymous' : undefined}
    />
    {fatalAt !== null && <FailoverPrompt mediaItemId={mediaItemId} positionSeconds={fatalAt} />}
    </>
  )
}
