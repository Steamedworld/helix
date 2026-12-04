package app.helix.cinema.helix

import android.app.Application
import androidx.annotation.OptIn
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.viewinterop.AndroidView
import androidx.lifecycle.ViewModelStore
import androidx.lifecycle.ViewModelStoreOwner
import androidx.lifecycle.viewmodel.compose.viewModel
import androidx.lifecycle.viewmodel.initializer
import androidx.lifecycle.viewmodel.viewModelFactory
import androidx.media3.common.util.UnstableApi
import androidx.media3.ui.AspectRatioFrameLayout
import androidx.media3.ui.PlayerView
import app.helix.android.PlayerViewModel
import app.helix.cinema.*
import app.helix.data.FailoverAlternative
import app.helix.playback.PlaybackState
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

/**
 * Screening over the Wave VI player: [PlayerViewModel] (Media3 engine, PlaybackController with its progress, conflict,
 * failover and resume repairs, and the verified offline copy through MediaVault). Cinema OS only draws the controls.
 *
 * Each viewing gets its own ViewModel store, cleared when the screen leaves, so the player's own final save in
 * `onCleared` runs exactly as it does in the classic app.
 */
class HelixScreening(
    private val sourceLabel: () -> String = { "This Home" },
    /** Told whether a video is genuinely playing, so the activity offers picture-in-picture only then (as the classic app does). */
    private val playing: (Boolean) -> Unit = {},
    /** On a television: the accepted Helix Connect request, bridged to the player it opens. */
    private val receiver: HelixReceiver? = null,
) : CinemaScreening {
    @Composable
    override fun session(playId: String, titleId: String, startSeconds: Double?): ScreeningSession {
        val app = LocalContext.current.applicationContext as Application
        val owner = remember(playId) { object : ViewModelStoreOwner { override val viewModelStore = ViewModelStore() } }
        DisposableEffect(owner) { onDispose { owner.viewModelStore.clear() } }
        val vm: PlayerViewModel = viewModel(viewModelStoreOwner = owner, key = "cinema-player-$playId", factory = viewModelFactory { initializer { PlayerViewModel(app, playId, startSeconds) } })
        val s = remember(vm) { Session(vm, sourceLabel) }
        LaunchedEffect(vm) {
            launch { vm.state.collect { s.state = it } }
            launch { vm.title.collect { s.name = it } }
            launch { vm.nextEpisodeId.collect { s.next = it } }
            launch { vm.conflict.collect { s.other = it?.position_seconds } }
            // The online path polls the controller into positionMs; the offline path drives the engine directly.
            if (vm.isOffline) while (true) { s.pos = vm.engine.positionMs; delay(500) } else vm.positionMs.collect { s.pos = it }
        }
        receiver?.let { rc -> if (rc.acceptedFor(playId) || s.bridged) { s.bridged = true; rc.Bridge(vm) { s.closedFlag = true } } }
        val live = (s.state as? PlaybackState.Active)?.playing == true
        LaunchedEffect(live) { playing(live) }
        DisposableEffect(Unit) { onDispose { playing(false) } }
        return s
    }

    private class Session(private val vm: PlayerViewModel, private val where: () -> String) : ScreeningSession {
        var state by mutableStateOf<PlaybackState>(PlaybackState.Idle)
        var pos by mutableLongStateOf(0L)
        var name by mutableStateOf<String?>(null)
        var next by mutableStateOf<String?>(null)
        var other by mutableStateOf<Double?>(null)
        var bridged = false
        var closedFlag by mutableStateOf(false)
        override val closed get() = closedFlag
        private var audioSel by mutableStateOf<Int?>(null)
        private var subSel by mutableStateOf<String?>(null)
        private var alternatives: List<FailoverAlternative> = emptyList()

        override val phase: ScreeningPhase get() = when (val s = state) {
            PlaybackState.Idle, PlaybackState.Preparing -> ScreeningPhase.Preparing
            is PlaybackState.Active -> ScreeningPhase.Active(s.playing, s.buffering)
            PlaybackState.Ended -> ScreeningPhase.Ended
            is PlaybackState.Failed -> ScreeningPhase.Failed(s.message, s.canRetry)
            is PlaybackState.SwitchOffer -> {
                alternatives = s.plan.alternatives
                ScreeningPhase.SwitchOffer("This copy stopped working.", "Your place is kept at ${clock((s.resumeAtSeconds * 1000).toLong())}.",
                    s.plan.alternatives.mapIndexed { i, a -> if (a.local) "This Home · copy ${i + 1}" else "${a.home.ifBlank { "Another Home" }} · copy ${i + 1}" })
            }
        }
        override val positionMs get() = pos
        override val durationMs get() = (state as? PlaybackState.Active)?.durationMs ?: 0L
        override val title get() = name
        override val sourceLabel get() = if (vm.isOffline) "On this device" else where()
        override val offline get() = vm.isOffline
        override val audio get() = vm.audioTracks.map { t -> TrackChoice(t.typeIndex.toString(), t.label.ifBlank { t.language ?: "Track ${t.typeIndex + 1}" }, (audioSel ?: vm.audioTracks.firstOrNull { it.isDefault }?.typeIndex) == t.typeIndex, t.deliverable) }
        override val subtitles get() = vm.subtitleTracks.map { t -> TrackChoice(t.id, t.label.ifBlank { t.language ?: "Subtitles" }, subSel == t.id, t.deliverable || t.burnIn, note = when { t.burnIn -> "Restarts the stream"; !t.deliverable -> "Not available"; else -> null }) }
        override val conflictAtMs get() = other?.let { (it * 1000).toLong() }
        override val nextPlayId get() = next

        override fun begin() = vm.begin()
        override fun playPause() = vm.playPause()
        override fun seekTo(ms: Long) { vm.seekTo(ms) }
        override fun seekBy(deltaMs: Long) { vm.seekBy(deltaMs) }
        override fun selectAudio(id: String) { id.toIntOrNull()?.let { audioSel = it; vm.selectAudio(it) } }
        override fun selectSubtitle(id: String?) { subSel = id; vm.selectSubtitle(id?.let { i -> vm.subtitleTracks.firstOrNull { it.id == i } }) }
        override fun retry() { vm.retry() }
        override fun switchTo(index: Int) { alternatives.getOrNull(index)?.let { vm.switchTo(it) } }
        override fun adoptOther() = vm.adoptOtherDevice()
        override fun keepMine() { vm.keepThisDevice() }
        override suspend fun finish() = vm.finish()

        @OptIn(UnstableApi::class)
        @Composable override fun Surface(modifier: Modifier) {
            AndroidView(factory = { ctx -> PlayerView(ctx).apply { useController = false; resizeMode = AspectRatioFrameLayout.RESIZE_MODE_FIT; player = vm.engine.player } },
                update = { it.player = vm.engine.player }, modifier = modifier)
        }
    }
}

internal fun clock(ms: Long): String { val sec = ms / 1000; val h = sec / 3600; val m = sec % 3600 / 60; val s = sec % 60; return if (h > 0) "%d:%02d:%02d".format(h, m, s) else "%d:%02d".format(m, s) }
