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
    val state: StateFlow<PlaybackState> = controller.state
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
        viewModelScope.launch {
            runCatching { container.api()!!.item(itemId) }.getOrNull()?.let { d -> title.value = d.title }
            controller.start(itemId, resume)
            nextEpisodeId.value = container.api()!!.nextEpisode(itemId)?.id
        }
        poll = viewModelScope.launch { while (isActive) { positionMs.value = controller.currentPositionMs(); delay(500) } }
    }

    fun playPause() { if (engine.player.isPlaying) controller.pause() else controller.play() }
    fun seekTo(ms: Long) = controller.seekTo(ms)
    fun seekBy(deltaMs: Long) = controller.seekTo((controller.currentPositionMs() + deltaMs).coerceAtLeast(0))
    fun selectAudio(i: Int) = controller.selectAudio(i)
    fun selectSubtitle(t: TrackOption?) = controller.selectSubtitle(t?.let { controller.trackUrl(it) }, t?.id)
    fun retry() = viewModelScope.launch { controller.retry() }
    fun switchTo(alt: FailoverAlternative) = viewModelScope.launch { controller.switchTo(alt) }
    fun isPlaying() = engine.player.isPlaying

    /** Persist the confirmed position and stop. Called when the user leaves the player. */
    suspend fun finish() { controller.stop() }

    override fun onCleared() {
        poll?.cancel()
        // Best-effort final save outside the (cancelled) viewModelScope.
        runBlocking(Dispatchers.IO) { withTimeoutOrNull(2_000) { controller.stop() } }
        session.release(); controller.release()
    }
}
