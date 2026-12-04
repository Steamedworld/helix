package app.helix.cinema.helix

import androidx.compose.runtime.*
import app.helix.android.AppContainer
import app.helix.android.PlayerViewModel
import app.helix.cast.CastApi
import app.helix.cast.CastReceiver
import app.helix.cast.Handoff
import app.helix.cast.ReceiverPlayer
import app.helix.cinema.*
import app.helix.playback.PlaybackState
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

/**
 * The television's side of Helix Connect over the Wave VI cast API, as the classic CastHost / CastBridge do it:
 * opt-in stored on this television only, requests polled from the Home's inbox, nothing plays until the viewer accepts
 * on screen (unless they chose automatic play here), and the accepted request is bridged to the local player
 * (position reports, controller commands). Playback uses this television's own session; no credential or media URL
 * travels through the handoff.
 */
class HelixReceiver(private val api: CastApi, private val prefs: AppContainer.CastPrefs, private val scope: CoroutineScope) : CinemaConnect {
    override val receivers: List<ConnectReceiver> = emptyList()
    override val families = HelixConnect.DEFAULT_FAMILIES
    override val link: ConnectLink = ConnectLink.Idle
    override val status: String? = null
    override fun refresh() {}
    override fun send(receiverId: String, playId: String, positionSeconds: Double) {}
    override fun playPause() {}
    override fun seekBy(deltaMs: Long) {}
    override suspend fun returnHere(): Double? = null
    override fun cancel() {}

    private var on by mutableStateOf(prefs.enabled)
    override val receiving: Boolean get() = on
    override fun setReceiving(on: Boolean) {
        prefs.enabled = on; this.on = on
        scope.launch { runCatching { api.setReceiver(on, prefs.autoAccept) } }
    }

    override var incoming by mutableStateOf<IncomingHandoff?>(null); private set
    private var raw: Handoff? = null
    private var answered: String? = null
    /** The accepted request, until its player picks it up. */
    var accepted: Handoff? = null; private set

    @Composable override fun Listen() {
        LaunchedEffect(on) {
            if (!on) { runCatching { api.setReceiver(false, false) }; return@LaunchedEffect }
            runCatching { api.setReceiver(true, prefs.autoAccept) }
            while (true) {
                val inbox = runCatching { api.inbox() }.getOrNull()
                val first = inbox?.handoffs?.firstOrNull { it.id != answered }
                if (first != null && incoming == null) {
                    raw = first
                    incoming = IncomingHandoff(first.id, first.controllerName.ifBlank { "Another of your devices" }, first.title, first.mediaItemId, first.startSeconds, inbox.autoAccept)
                }
                delay(3_000)
            }
        }
    }

    override fun answer(accept: Boolean): IncomingHandoff? {
        val h = raw; val i = incoming
        incoming = null; raw = null; answered = h?.id
        if (h == null) return null
        if (!accept) { scope.launch { runCatching { api.respond(h.id, false) } }; return null }
        accepted = h
        return i
    }

    /**
     * Runs while the player for an accepted request is on screen: confirms acceptance, applies the controller's language
     * choice once the tracks are known, then reports position and applies commands until the request ends.
     */
    /** True when the player about to open for [playId] is the one this television just accepted. */
    fun acceptedFor(playId: String) = accepted?.mediaItemId == playId

    /**
     * Runs while the player for an accepted request is on screen: confirms acceptance, applies the controller's language
     * choice once the tracks are known, then reports position and applies commands until the request ends.
     */
    @Composable fun Bridge(vm: PlayerViewModel, onEnded: () -> Unit) {
        // Taken once: the request belongs to this player for as long as it is on screen.
        val h0 = remember(vm) { accepted?.takeIf { it.mediaItemId == vm.itemId }?.also { accepted = null } } ?: return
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
        LaunchedEffect(h0.id) {
            val r = CastReceiver(api, adapter)
            runCatching { api.respond(h0.id, true) }
            val h = runCatching { api.get(h0.id) }.getOrNull() ?: return@LaunchedEffect onEnded()
            delay(2_500)
            h.audioLanguage?.let { l -> vm.audioTracks.firstOrNull { it.language.equals(l, true) }?.let { vm.selectAudio(it.typeIndex) } }
            h.subtitleLanguage?.let { l -> vm.subtitleTracks.firstOrNull { it.language.equals(l, true) }?.let { vm.selectSubtitle(it) } }
            runCatching { r.run(h) }; onEnded()
        }
    }
}
