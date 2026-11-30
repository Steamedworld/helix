package app.helix.tv

import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.navigation.NavHostController
import app.helix.android.*
import app.helix.cast.*
import app.helix.playback.PlaybackState
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

/**
 * Receives handoffs from the same member's other devices. Opt-in is stored on this TV only. Playback starts only after
 * the viewer confirms on screen — unless they turned on "Play automatically" on this TV in Account settings.
 * Playback itself uses this TV's own session; no credential or media URL travels through the handoff.
 */
@Composable
fun CastHost(nav: NavHostController) {
    val prefs = Helix.container.castPrefs()
    val http = Helix.container.manager()?.http ?: return
    val api = remember(http) { HttpCastApi(http) }
    val scope = rememberCoroutineScope()
    var pending by remember { mutableStateOf<Handoff?>(null) }
    val enabled = prefs.enabled
    LaunchedEffect(enabled) {
        if (!enabled) { runCatching { api.setReceiver(false, false) }; return@LaunchedEffect }
        runCatching { api.setReceiver(true, prefs.autoAccept) }
        while (true) {
            val inbox = runCatching { api.inbox() }.getOrNull()
            val first = inbox?.handoffs?.firstOrNull()
            if (first != null && pending == null) {
                if (inbox.autoAccept) nav.navigate(TvRoutes.player(first.mediaItemId, first.startSeconds, first.id)) else pending = first
            }
            delay(3_000)
        }
    }
    pending?.let { h ->
        val decline = { pending = null; scope.launch { runCatching { api.respond(h.id, false) } }; Unit }
        AlertDialog(
            onDismissRequest = decline,
            title = { Text("Play on this TV?") },
            text = { Text("${h.controllerName} wants to play ${h.title.ifBlank { "a title" }} here.") },
            confirmButton = { Button({ pending = null; nav.navigate(TvRoutes.player(h.mediaItemId, h.startSeconds, h.id)) }) { Text("Play") } },
            dismissButton = { TextButton(decline) { Text("Not now") } },
        )
    }
}

/** Connects the on-screen player to the handoff: confirms acceptance, reports position, applies controller commands. */
@Composable
fun CastBridge(vm: PlayerViewModel, handoffId: String, onDone: () -> Unit) {
    val http = Helix.container.manager()?.http ?: return
    val api = remember(http) { HttpCastApi(http) }
    val adapter = remember(vm) { object : ReceiverPlayer {
        override suspend fun load(mediaItemId: String, startSeconds: Double, audioLanguage: String?, subtitleLanguage: String?) {}
        override fun play() { if (!vm.isPlaying()) vm.playPause() }
        override fun pause() { if (vm.isPlaying()) vm.playPause() }
        override fun seekTo(seconds: Double) = vm.seekTo((seconds * 1000).toLong())
        override fun stop() { vm.engine.player.stop() }
        override val positionSeconds get() = vm.positionMs.value / 1000.0
        override val durationSeconds: Double? get() = vm.engine.player.duration.takeIf { it > 0 }?.div(1000.0)
        override val isPlaying get() = vm.isPlaying()
        override val ended get() = vm.state.value is PlaybackState.Ended
        override val failed get() = vm.state.value is PlaybackState.Failed
    } }
    LaunchedEffect(handoffId) {
        val r = CastReceiver(api, adapter)
        runCatching { api.respond(handoffId, true) }
        var h = runCatching { api.get(handoffId) }.getOrNull() ?: return@LaunchedEffect onDone()
        // Language preferences from the controller, applied once the file's tracks are known.
        delay(2_500)
        h.audioLanguage?.let { l -> vm.audioTracks.firstOrNull { it.language.equals(l, true) }?.let { vm.selectAudio(it.typeIndex) } }
        h.subtitleLanguage?.let { l -> vm.subtitleTracks.firstOrNull { it.language.equals(l, true) }?.let { vm.selectSubtitle(it) } }
        r.run(h); onDone()
    }
}
