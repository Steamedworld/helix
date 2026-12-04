package app.helix.android

import android.app.Application
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import androidx.media3.session.MediaSession
import app.helix.data.FailoverAlternative
import app.helix.data.TrackOption
import app.helix.playback.PlaybackController
import app.helix.playback.PlaybackState
import kotlinx.coroutines.*
import kotlinx.coroutines.flow.*

/**
 * Owns the player for one viewing. It lives in a ViewModel (not the composition), so rotation, window resizing and
 * returning from picture-in-picture never restart playback or lose the confirmed position.
 */
class PlayerViewModel(app: Application, val itemId: String, private val resume: Double?) : AndroidViewModel(app) {
    private val container = Helix.container
    val engine = Media3Engine(app, container.mediaClient, container.offline::openAsset)
    private val session = MediaSession.Builder(app, engine.player).setId("helix-${itemId.take(8)}-${System.nanoTime()}").build()
    private val controller = PlaybackController(
        container.api()!!, engine, { DeviceProfile.build(app) }, viewModelScope, onSaved = container.offline::noteHome,
    )
    /** Non-null when a verified, in-date downloaded copy exists: playback then needs no connection to the Home. */
    private val offlineCopy = container.offline.playableCopy(itemId)
    val isOffline: Boolean get() = offlineCopy != null
    private val offlineState = MutableStateFlow<PlaybackState>(PlaybackState.Idle)
    val state: StateFlow<PlaybackState> = if (offlineCopy != null) offlineState else controller.state
    /** Non-null when another device moved this title's progress; the viewer picks whose place to keep. */
    val conflict = controller.progressConflict
    fun adoptOtherDevice() = controller.adoptRemoteProgress()
    fun keepThisDevice() = viewModelScope.launch { controller.keepMyProgress() }
    val title = MutableStateFlow<String?>(null)
    val positionMs = MutableStateFlow(0L)
    val audioTracks: List<TrackOption> get() = offlineCopy?.let(::offlineAudio) ?: controller.audioTracks
    val subtitleTracks: List<TrackOption> get() = offlineCopy?.let(::offlineSubtitles) ?: controller.subtitleTracks

    private fun trackLabel(language: String?, title: String?, n: Int) = title?.takeIf { it.isNotBlank() } ?: language?.let { java.util.Locale.forLanguageTag(it).displayLanguage.ifBlank { it } } ?: "Track $n"
    private fun offlineAudio(r: app.helix.offline.DownloadRecord) = r.audioTracks.mapIndexed { i, a ->
        TrackOption(a.id, typeIndex = a.offlineIndex, label = trackLabel(a.language, a.title, i + 1), language = a.language, isDefault = a.isDefault) }
    private fun offlineSubtitles(r: app.helix.offline.DownloadRecord) = r.subtitleTracks.mapIndexed { i, t ->
        TrackOption(t.id, label = trackLabel(t.language, t.title, i + 1) + (if (t.isForced) " (Forced)" else "") + (if (t.isHearingImpaired) " (SDH)" else ""), language = t.language, isForced = t.isForced)
    } + r.unsupportedTracks.filter { it.kind == "subtitle" }.map { TrackOption(it.id, label = trackLabel(it.language, null, 0) + " · not available offline", language = it.language, deliverable = false) }
    var nextEpisodeId = MutableStateFlow<String?>(null); private set
    private var started = false
    private var poll: Job? = null

    fun begin() {
        if (started) return; started = true
        offlineCopy?.let { beginOffline(it); return }
        viewModelScope.launch {
            runCatching { container.api()!!.item(itemId) }.getOrNull()?.let { d -> title.value = d.title }
            controller.start(itemId, resume)
            nextEpisodeId.value = container.api()!!.nextEpisode(itemId)?.id
        }
        poll = viewModelScope.launch { while (isActive) { positionMs.value = controller.currentPositionMs(); delay(500) } }
    }

    private var offlineBase: Int? = null
    private var offlineReset = false
    private var lastRecordMs = -1L
    private var ended = false

    private var offlineStarted = false
    private var wantedAudio: Int? = null
    private var wantedSubtitle: String? = null
    private var tracksApplied = false

    /** Plays the encrypted local copy. Progress goes to the local queue (per member) and is reconciled with the Home on reconnect. */
    private fun beginOffline(rec: app.helix.offline.DownloadRecord) {
        title.value = rec.title
        val recorder = container.offline.progressRecorder()
        val uid = (container.manager()?.state?.value as? app.helix.auth.AuthState.SignedIn)?.user?.id ?: return
        offlineReset = resume == 0.0
        offlineState.value = PlaybackState.Preparing
        val choice = app.helix.offline.TrackSelector.choose(rec, container.trackPreferences.get(uid))
        wantedAudio = rec.audioTracks.firstOrNull { it.id == choice.audioId }?.offlineIndex
        wantedSubtitle = choice.subtitleId
        fun record(completed: Boolean) {
            // Nothing is written until playback was actually seen running: a failed start must not move the saved place.
            if (offlineStarted && engine.durationMs > 0) recorder.record(uid, itemId, engine.positionMs / 1000.0, engine.durationMs / 1000.0, completed || ended, offlineBase, offlineReset)
        }
        engine.listener = { e ->
            when (e) {
                is app.helix.playback.EngineEvent.IsPlaying -> {
                    if (e.playing) { offlineStarted = true; ended = false } else record(false)
                    // Media3 reports "not playing" after "ended": that must not replace the finished state.
                    if (!ended) offlineState.value = PlaybackState.Active(e.playing, false, engine.positionMs, engine.durationMs)
                }
                app.helix.playback.EngineEvent.Ready -> {
                    if (!tracksApplied) { tracksApplied = true; wantedAudio?.let(engine::selectAudio); engine.selectOfflineSubtitle(wantedSubtitle) }
                    offlineState.value = PlaybackState.Active(engine.player.isPlaying, false, engine.positionMs, engine.durationMs)
                }
                app.helix.playback.EngineEvent.Buffering -> offlineState.value = PlaybackState.Active(engine.player.isPlaying, true, engine.positionMs, engine.durationMs)
                app.helix.playback.EngineEvent.Ended -> { ended = true; record(true); offlineState.value = PlaybackState.Ended }
                is app.helix.playback.EngineEvent.Error -> viewModelScope.launch {
                    val intact = container.offline.verify(rec.localId)
                    offlineState.value = PlaybackState.Failed("error", if (intact) "This downloaded copy could not be played." else "This downloaded copy is damaged. Remove it and download it again.", false)
                }
            }
        }
        poll = viewModelScope.launch {
            // Ask the Home briefly; when it cannot be reached the place kept on this device is used.
            val home = withTimeoutOrNull(1_500) { runCatching { container.api()?.watchState(itemId) }.getOrNull() }
            val local = container.offline.localPosition(uid, itemId)
            offlineBase = home?.revision ?: local?.revision ?: rec.baseRevision
            val unsynced = container.offline.unsyncedProgress(uid, itemId)
            val startSec = app.helix.offline.OfflineResume.choose(resume, unsynced, home, local)
            engine.prepareOffline(container.offline.mediaUri(rec), (startSec * 1000).toLong(),
                rec.subtitleTracks.map { OfflineSubtitle(it.id, container.offline.subtitleUri(rec, it.id), it.language, it.title ?: it.language ?: "Subtitles") })
            engine.play()
            while (isActive) {
                positionMs.value = engine.positionMs
                if (engine.player.isPlaying && kotlin.math.abs(engine.positionMs - lastRecordMs) >= 5_000) { lastRecordMs = engine.positionMs; record(false) }
                delay(500)
            }
        }
        offlineRecorder = { record(it) }
    }

    private fun rememberTracks(update: (app.helix.offline.TrackPreferences) -> app.helix.offline.TrackPreferences) {
        val uid = (container.manager()?.state?.value as? app.helix.auth.AuthState.SignedIn)?.user?.id ?: return
        container.trackPreferences.put(uid, update(container.trackPreferences.get(uid)))
    }
    private var offlineRecorder: ((Boolean) -> Unit)? = null

    fun playPause() { if (engine.player.isPlaying) { if (isOffline) engine.pause() else controller.pause() } else { if (isOffline) engine.play() else controller.play() } }
    fun seekTo(ms: Long) = if (isOffline) engine.seekTo(ms) else controller.seekTo(ms)
    fun seekBy(deltaMs: Long) = seekTo((if (isOffline) engine.positionMs else controller.currentPositionMs()).plus(deltaMs).coerceAtLeast(0))
    fun selectAudio(i: Int) {
        if (!isOffline) { controller.selectAudio(i); return }
        engine.selectAudio(i)
        offlineCopy?.audioTracks?.firstOrNull { it.offlineIndex == i }?.language?.let { l -> rememberTracks { it.copy(audioLanguage = l) } }
    }
    fun selectSubtitle(t: TrackOption?) {
        if (!isOffline) { controller.selectSubtitle(t?.let { controller.trackUrl(it) }, t?.id); return }
        if (t != null && !t.deliverable) return
        engine.selectOfflineSubtitle(t?.id)
        rememberTracks { it.copy(subtitleLanguage = t?.language ?: it.subtitleLanguage, subtitleMode = if (t == null) app.helix.offline.SubtitleMode.OFF else if (t.isForced) app.helix.offline.SubtitleMode.FORCED_ONLY else app.helix.offline.SubtitleMode.ON) }
    }
    fun retry() = viewModelScope.launch { controller.retry() }
    fun switchTo(alt: FailoverAlternative) = viewModelScope.launch { controller.switchTo(alt) }
    fun isPlaying() = engine.player.isPlaying

    /** Persist the confirmed position and stop. Called when the user leaves the player. */
    suspend fun finish() { if (isOffline) { offlineRecorder?.invoke(false); container.offline.syncProgress() } else controller.stop() }

    override fun onCleared() {
        poll?.cancel()
        // Best-effort final save outside the (cancelled) viewModelScope.
        if (isOffline) offlineRecorder?.invoke(false) else {
            val persist = controller.detach()      // ExoPlayer may only be touched here, on the main thread
            runBlocking(Dispatchers.IO) { withTimeoutOrNull(2_000) { persist() } }
        }
        session.release(); controller.release()
    }
}
