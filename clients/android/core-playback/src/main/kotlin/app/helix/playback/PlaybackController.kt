package app.helix.playback

import app.helix.data.*
import app.helix.network.ApiException
import kotlinx.coroutines.*
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import java.time.Instant

sealed interface PlaybackState {
    data object Idle : PlaybackState
    data object Preparing : PlaybackState
    data class Active(val playing: Boolean, val buffering: Boolean, val positionMs: Long, val durationMs: Long) : PlaybackState
    data object Ended : PlaybackState
    /** Playback cannot continue. [reason]: unsupported | session | network | error. */
    data class Failed(val reason: String, val message: String, val canRetry: Boolean) : PlaybackState
    /** The Home found other copies that can continue from the last confirmed position; the user picks. */
    data class SwitchOffer(val plan: FailoverPlan, val resumeAtSeconds: Double) : PlaybackState
}

data class PlaybackConfig(
    val progressIntervalMs: Long = 10_000,
    val maxRecoveries: Int = 2,
    /** Treat as watched when this fraction has been played or the stream ended. */
    val completedFraction: Double = 0.95,
)

/**
 * Drives one playback: decision → engine → progress → recovery.
 *
 * Invariants (tested):
 *  - Progress is only written after the engine actually reported playing; a failed prepare never moves the
 *    stored position.
 *  - The "confirmed position" is the last position at which playback was observed running; recovery and
 *    switching resume from it, never from an optimistic seek target.
 *  - The Home decides direct/remux/transcode; this class never transcodes or second-guesses it.
 */
class PlaybackController(
    private val api: HelixApi,
    private val engine: PlayerEngine,
    private val profile: () -> ClientProfile,
    private val scope: CoroutineScope,
    private val config: PlaybackConfig = PlaybackConfig(),
    private val clock: () -> Instant = Instant::now,
    /** Called with the Home's new state after each accepted save, so screens and offline resume stay current. */
    private val onSaved: (String, WatchState) -> Unit = { _, _ -> },
) {
    private val _state = MutableStateFlow<PlaybackState>(PlaybackState.Idle)
    val state: StateFlow<PlaybackState> = _state

    private var itemId: String? = null
    private var decision: PlaybackDecision? = null
    private var startedPlaying = false
    private var confirmedMs = 0L
    private var durationMs = 0L
    private var recoveries = 0
    private var failedIds = mutableListOf<String>()
    private var tickJob: Job? = null
    private var audioIndex: Int? = null
    private var subtitleId: String? = null
    private var lastSavedMs = -1L
    private var playingNow = false
    /** The progress revision this device last saw; sent with every save so a stale device can't overwrite a newer one. */
    private var baseRevision = 0
    private val _conflict = MutableStateFlow<WatchState?>(null)
    /** Non-null while another device has moved this title's progress and we are not writing until the viewer chooses. */
    val progressConflict: StateFlow<WatchState?> = _conflict
    /** Converted streams that the Home starts at an offset (seekMode=restart) report positions relative to it. */
    private var offsetMs = 0L
    private var restartSeek = false
    private fun abs(engineMs: Long) = offsetMs + engineMs
    var currentItemId: String? = null; private set
    val lastConfirmedSeconds: Double get() = confirmedMs / 1000.0
    /**
     * Where the player is now, for display and relative skips (accounts for converted streams that start at an
     * offset). Follows a seek made while paused; what gets saved is still the confirmed position.
     */
    fun currentPositionMs(): Long =
        if (startedPlaying && _state.value is PlaybackState.Active) abs(engine.positionMs) else confirmedMs

    init { engine.listener = ::onEngine }

    /**
     * [resumeFromSeconds] null → resume from this member's stored progress on the Home (finished titles and the
     * first few seconds start from the beginning); 0 → restart; any other value → that position.
     */
    suspend fun start(mediaItemId: String, resumeFromSeconds: Double? = null) {
        reset(mediaItemId)
        val ws = fetchState(mediaItemId)
        baseRevision = ws?.revision ?: 0
        val from = resumeFromSeconds ?: storedResume(ws)
        confirmedMs = ((from ?: 0.0) * 1000).toLong()
        prepare(from)
    }

    private suspend fun fetchState(id: String): WatchState? = try { api.watchState(id) } catch (_: ApiException.SessionEnded) { null } catch (_: ApiException) { null }

    private fun storedResume(ws: WatchState?): Double? {
        if (ws == null) return null
        val dur = ws.duration_seconds
        if (ws.completed || ws.position_seconds < 5.0) return null
        if (dur != null && dur > 0 && ws.position_seconds >= dur * config.completedFraction) return null
        return ws.position_seconds
    }

    private fun reset(mediaItemId: String) {
        tickJob?.cancel(); itemId = mediaItemId; currentItemId = mediaItemId; startedPlaying = false; confirmedMs = 0; durationMs = 0
        recoveries = 0; failedIds = mutableListOf(); lastSavedMs = -1; playingNow = false; _conflict.value = null
    }

    private suspend fun prepare(startSeconds: Double?) {
        val id = itemId ?: return
        _state.value = PlaybackState.Preparing
        val d = try {
            api.decide(id, DecisionRequest(profile(), audioTrack = audioIndex, subtitleTrack = subtitleId, startSeconds = startSeconds))
        } catch (e: ApiException.SessionEnded) { _state.value = PlaybackState.Failed("session", e.message ?: "", false); return
        } catch (e: ApiException.Offline) { _state.value = PlaybackState.Failed("network", e.message ?: "", true); return
        } catch (e: ApiException.Timeout) { _state.value = PlaybackState.Failed("network", e.message ?: "", true); return
        } catch (e: ApiException) { _state.value = PlaybackState.Failed("error", e.message ?: "", true); return }
        decision = d
        val url = api.media(d.streamUrl)
        if (d.strategy == "unsupported" || url == null) {
            _state.value = PlaybackState.Failed("unsupported", "This video can't be played on this device.", false); return
        }
        durationMs = ((d.durationSeconds ?: 0.0) * 1000).toLong()
        restartSeek = d.seekMode == "restart"
        // Native seeking: the player jumps to the requested point itself. Restart mode: the Home already began
        // the stream at d.startSeconds, so the player starts at 0 of that stream.
        val wanted = ((startSeconds ?: d.startSeconds) * 1000).toLong()
        offsetMs = if (restartSeek) (d.startSeconds * 1000).toLong() else 0L
        val startMs = if (restartSeek) 0L else wanted
        if (startedPlaying.not()) confirmedMs = maxOf(confirmedMs, 0)
        val sub = d.subtitle?.takeIf { it.url.isNotEmpty() }
        engine.prepare(url, startMs, shiftedSubtitle(api.media(sub?.url)), sub?.forced == true)
        engine.play()
        _state.value = PlaybackState.Active(playing = false, buffering = true, positionMs = abs(startMs), durationMs = durationMs)
    }

    fun play() = engine.play()
    fun pause() = engine.pause()
    fun seekTo(ms: Long) {
        val target = ms.coerceAtLeast(0)
        if (restartSeek) scope.launch { prepare(target / 1000.0) }   // the Home restarts the conversion at the new point
        else engine.seekTo(target)
    }
    /**
     * A directly played file carries every track, so the player switches itself. A converted stream carries only
     * the track the Home put in it, so the Home has to build a new one.
     */
    fun selectAudio(index: Int) {
        audioIndex = index
        if (decision?.strategy == "direct_play") { engine.selectAudio(index); return }
        val at = currentPositionMs() / 1000.0
        val resumePlaying = playingNow
        scope.launch { prepare(at); if (!resumePlaying) engine.pause() }
    }
    fun selectSubtitle(trackUrl: String?, id: String? = null) { subtitleId = id; engine.selectSubtitle(shiftedSubtitle(trackUrl)) }

    /** A restarted stream's timeline begins at zero, so the Home must shift cue times by the same offset. */
    private fun shiftedSubtitle(url: String?): String? =
        if (url == null || offsetMs == 0L) url else "$url${if ('?' in url) '&' else '?'}offset=${offsetMs / 1000.0}"
    val audioTracks: List<TrackOption> get() = decision?.audioTracks.orEmpty()
    val subtitleTracks: List<TrackOption> get() = decision?.subtitleTracks.orEmpty()
    fun trackUrl(t: TrackOption): String? = api.media(t.url)

    private fun onEngine(e: EngineEvent) {
        when (e) {
            is EngineEvent.IsPlaying -> {
                playingNow = e.playing
                val pos = abs(e.positionMs)
                if (e.playing) { startedPlaying = true; confirmedMs = pos; startTicker() } else if (startedPlaying) confirmedMs = pos
                _state.value = PlaybackState.Active(e.playing, false, pos, maxOf(durationMs, abs(engine.durationMs).takeIf { !restartSeek } ?: 0L))
            }
            EngineEvent.Buffering -> (_state.value as? PlaybackState.Active)?.let { _state.value = it.copy(buffering = true) }
            EngineEvent.Ready -> {
                // Tracks are only known once ready; re-apply the viewer's choice to a directly played file.
                if (decision?.strategy == "direct_play") audioIndex?.let(engine::selectAudio)
                (_state.value as? PlaybackState.Active)?.let { _state.value = it.copy(buffering = false, durationMs = maxOf(durationMs, engine.durationMs)) }
            }
            EngineEvent.Ended -> { playingNow = false; tickJob?.cancel(); scope.launch { confirmedMs = maxOf(confirmedMs, durationMs); save(final = true, ended = true); _state.value = PlaybackState.Ended } }
            is EngineEvent.Error -> scope.launch { recover(e) }
        }
    }

    private fun startTicker() {
        if (tickJob?.isActive == true) return
        tickJob = scope.launch {
            while (isActive) {
                delay(config.progressIntervalMs)
                if (playingNow) { confirmedMs = abs(engine.positionMs); save(final = false) }
            }
        }
    }

    private fun knownDurationMs() = maxOf(durationMs, engine.durationMs)

    /** [totalMs] is a default argument so the engine is read on the caller's thread, before any suspension. */
    private suspend fun save(final: Boolean, ended: Boolean = false, totalMs: Long = knownDurationMs()) {
        val id = itemId ?: return
        if (!startedPlaying) return                      // never started: do not touch stored progress
        if (_conflict.value != null) return              // another device moved on: wait for the viewer's choice
        if (!final && confirmedMs == lastSavedMs) return
        val dur = totalMs.takeIf { it > 0 }
        val completed = ended || (dur != null && confirmedMs >= dur * config.completedFraction)
        try {
            when (val r = api.saveProgressChecked(id, confirmedMs / 1000.0, dur?.div(1000.0), completed, baseRevision)) {
                is SaveResult.Saved -> { baseRevision = r.state.revision; lastSavedMs = confirmedMs; onSaved(id, r.state) }
                is SaveResult.Conflict -> _conflict.value = r.current
            }
        } catch (_: ApiException) { /* progress is best effort; the next tick retries */ }
    }

    private suspend fun recover(e: EngineEvent.Error) {
        val id = itemId ?: return
        playingNow = false
        if (!e.recoverable) { _state.value = PlaybackState.Failed("unsupported", "This video can't be played on this device.", false); return }
        if (recoveries < config.maxRecoveries) {
            recoveries++
            prepare(confirmedMs / 1000.0)          // fresh signed URL, same confirmed position
            return
        }
        failedIds.add(id)
        try {
            val plan = api.planFailover(id, FailoverBody(confirmedMs / 1000.0, failedIds.toList()))
            _state.value = if (plan.alternatives.isNotEmpty() && plan.action != "none") PlaybackState.SwitchOffer(plan, confirmedMs / 1000.0)
            else PlaybackState.Failed("error", "Playback stopped and no other copy is available.", true)
        } catch (_: ApiException) { _state.value = PlaybackState.Failed("network", "Can't reach your Home.", true) }
    }

    /** Continue the current title from the last confirmed position (after the user fixed their connection). */
    suspend fun retry() { recoveries = 0; prepare(confirmedMs / 1000.0) }

    /** Called by the app when the user accepts an offered copy. */
    suspend fun switchTo(alt: FailoverAlternative) {
        val resume = alt.resumeAt
        reset(alt.mediaItemId); confirmedMs = (resume * 1000).toLong()
        prepare(resume)
    }

    /** Stop and persist the last confirmed position (only if playback ever started). */
    suspend fun stop() = detach().invoke()

    /**
     * Does everything that touches the engine now, on the calling (player) thread, and returns the remaining
     * network save, which may run on any dispatcher.
     */
    fun detach(): suspend () -> Unit {
        tickJob?.cancel()
        if (startedPlaying && playingNow) confirmedMs = abs(engine.positionMs)
        val totalMs = knownDurationMs()
        engine.pause(); _state.value = PlaybackState.Idle
        return { save(final = true, totalMs = totalMs) }
    }

    fun release() { tickJob?.cancel(); engine.listener = null; engine.release() }

    /** The viewer chose the other device's place: jump there and continue syncing from its revision. */
    fun adoptRemoteProgress() {
        val cur = _conflict.value ?: return
        baseRevision = cur.revision; _conflict.value = null
        confirmedMs = (cur.position_seconds * 1000).toLong(); lastSavedMs = confirmedMs
        seekTo(confirmedMs)
    }

    /** The viewer chose to keep this device's place: overwrite deliberately, once. */
    suspend fun keepMyProgress() {
        val cur = _conflict.value ?: return
        val id = itemId ?: return
        baseRevision = cur.revision; _conflict.value = null
        val dur = maxOf(durationMs, engine.durationMs).takeIf { it > 0 }
        try { api.saveProgressChecked(id, confirmedMs / 1000.0, dur?.div(1000.0), false, baseRevision, force = true).let { if (it is SaveResult.Saved) { baseRevision = it.state.revision; lastSavedMs = confirmedMs } } } catch (_: ApiException) {}
    }
}
