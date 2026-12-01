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
    val engine = Media3Engine(app, container.mediaClient)
    private val session = MediaSession.Builder(app, engine.player).setId("helix-${itemId.take(8)}-${System.nanoTime()}").build()
    private val controller = PlaybackController(
        container.api()!!, engine, { DeviceProfile.build(app) }, viewModelScope,
    )
    /** Non-null when a verified, in-date downloaded copy exists: playback then needs no connection to the Home. */
    private val offlineCopy = container.offline.playableFile(itemId)
    val isOffline: Boolean get() = offlineCopy != null
    private val offlineState = MutableStateFlow<PlaybackState>(PlaybackState.Idle)
    val state: StateFlow<PlaybackState> = if (offlineCopy != null) offlineState else controller.state
    /** Non-null when another device moved this title's progress; the viewer picks whose place to keep. */
    val conflict = controller.progressConflict
    fun adoptOtherDevice() = controller.adoptRemoteProgress()
    fun keepThisDevice() = viewModelScope.launch { controller.keepMyProgress() }
    val title = MutableStateFlow<String?>(null)
    val positionMs = MutableStateFlow(0L)
    val audioTracks get() = controller.audioTracks
    val subtitleTracks get() = controller.subtitleTracks
    var nextEpisodeId = MutableStateFlow<String?>(null); private set
    private var started = false
    private var poll: Job? = null

    fun begin() {
        if (started) return; started = true
        offlineCopy?.let { (file, rec) -> beginOffline(file, rec); return }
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

    /** Plays the local file. Progress goes to the local queue (per member) and is reconciled with the Home on reconnect. */
    private fun beginOffline(file: java.io.File, rec: app.helix.offline.DownloadRecord) {
        title.value = rec.title
        offlineBase = rec.baseRevision
        val recorder = container.offline.progressRecorder()
        val uid = (container.manager()?.state?.value as? app.helix.auth.AuthState.SignedIn)?.user?.id ?: return
        offlineReset = resume == 0.0
        offlineState.value = PlaybackState.Preparing
        engine.listener = { e ->
            when (e) {
                is app.helix.playback.EngineEvent.IsPlaying, app.helix.playback.EngineEvent.Ready -> offlineState.value = PlaybackState.Active(engine.player.isPlaying, false, engine.positionMs, engine.durationMs)
                app.helix.playback.EngineEvent.Buffering -> offlineState.value = PlaybackState.Active(engine.player.isPlaying, true, engine.positionMs, engine.durationMs)
                app.helix.playback.EngineEvent.Ended -> { ended = true; offlineState.value = PlaybackState.Ended }
                is app.helix.playback.EngineEvent.Error -> offlineState.value = PlaybackState.Failed("error", "This downloaded copy could not be played.", false)
            }
        }
        poll = viewModelScope.launch {
            // Online with a downloaded copy: refresh the baseline and resume from the Home's saved place. Offline: from the last local place.
            val home = withTimeoutOrNull(1_500) { runCatching { container.api()?.watchState(itemId) }.getOrNull() }
            if (home != null) offlineBase = home.revision
            val local = container.offline.localProgress(uid, itemId)
            val startSec = resume?.takeIf { it >= 0 } ?: local?.positionSeconds ?: home?.takeIf { !it.completed }?.position_seconds ?: 0.0
            engine.prepare(android.net.Uri.fromFile(file).toString(), (startSec * 1000).toLong(), null, false); engine.play()
            while (isActive) {
                positionMs.value = engine.positionMs
                val p = engine.positionMs
                if (kotlin.math.abs(p - lastRecordMs) >= 5_000 && engine.durationMs > 0) {
                    lastRecordMs = p
                    recorder.record(uid, itemId, p / 1000.0, engine.durationMs / 1000.0, false, offlineBase, offlineReset)
                }
                delay(500)
            }
        }
        offlineRecorder = { completed -> recorder.record(uid, itemId, engine.positionMs / 1000.0, engine.durationMs.takeIf { it > 0 }?.div(1000.0), completed || ended, offlineBase, offlineReset) }
    }
    private var offlineRecorder: ((Boolean) -> Unit)? = null

    fun playPause() { if (engine.player.isPlaying) { if (isOffline) engine.pause() else controller.pause() } else { if (isOffline) engine.play() else controller.play() } }
    fun seekTo(ms: Long) = if (isOffline) engine.seekTo(ms) else controller.seekTo(ms)
    fun seekBy(deltaMs: Long) = seekTo((if (isOffline) engine.positionMs else controller.currentPositionMs()).plus(deltaMs).coerceAtLeast(0))
    fun selectAudio(i: Int) = controller.selectAudio(i)
    fun selectSubtitle(t: TrackOption?) = controller.selectSubtitle(t?.let { controller.trackUrl(it) }, t?.id)
    fun retry() = viewModelScope.launch { controller.retry() }
    fun switchTo(alt: FailoverAlternative) = viewModelScope.launch { controller.switchTo(alt) }
    fun isPlaying() = engine.player.isPlaying

    /** Persist the confirmed position and stop. Called when the user leaves the player. */
    suspend fun finish() { if (isOffline) offlineRecorder?.invoke(false) else controller.stop() }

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
