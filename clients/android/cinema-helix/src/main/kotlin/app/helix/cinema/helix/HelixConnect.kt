package app.helix.cinema.helix

import androidx.compose.runtime.*
import app.helix.cast.CastController
import app.helix.cast.Handoff
import app.helix.cinema.*
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

/**
 * Helix Connect over the Wave VI cast API (`/api/v1/cast/…` through [CastController]): the member's own televisions that
 * opted in, a handoff the television must accept, transport commands and the confirmed place on return. The same flow
 * as the classic app's "Play on TV". Google Cast and DLNA are shown with the Home's own adapter status; neither is
 * offered (Google Cast BLOCKED, DLNA deferred).
 */
class HelixConnect(private val controller: CastController, private val scope: CoroutineScope) : CinemaConnect {
    override var receivers by mutableStateOf<List<ConnectReceiver>>(emptyList()); private set
    override var families by mutableStateOf(DEFAULT_FAMILIES); private set
    override var link by mutableStateOf<ConnectLink>(ConnectLink.Idle); private set
    override var status by mutableStateOf<String?>("Looking for your televisions…"); private set
    private var raw = emptyList<app.helix.cast.Receiver>()
    private var handoff by mutableStateOf<Handoff?>(null)
    private var target = ""
    private var misses = 0

    override fun refresh() {
        scope.launch {
            try {
                raw = runCatching { controller.pickerReceivers() }.recoverCatching { controller.receivers() }.getOrThrow()
                receivers = raw.map { r -> ConnectReceiver(r.id, r.name, r.available,
                    when { !r.available -> "Not reachable"; r.activePlayback != null -> "Playing now"; r.autoAccept -> "Ready · starts without asking"; else -> "Ready · asks on the television" }) }
                status = if (raw.isEmpty()) "No television is ready. On the television, open Settings and turn on “Play from my other devices”." else null
            } catch (e: CancellationException) { throw e } catch (_: Exception) { status = "Your Home did not answer. Try again in a moment." }
            runCatching { controller.adapters() }.getOrNull()?.takeIf { it.isNotEmpty() }?.let { list ->
                families = DEFAULT_FAMILIES.map { f -> list.firstOrNull { it.kind.equals(if (f.name == "Google Cast") "google_cast" else "dlna", true) }
                    ?.let { a -> f.copy(note = a.note.ifBlank { f.note }) } ?: f }
            }
        }
    }

    @Composable override fun Drive() {
        LaunchedEffect(Unit) { refresh() }
        val h = handoff
        LaunchedEffect(h?.id) {
            if (h == null) return@LaunchedEffect
            while (true) {
                delay(1_500)
                val cur = try { controller.status(h) } catch (e: CancellationException) { throw e } catch (_: Exception) { null }
                if (cur == null) { if (++misses >= 4) { link = ConnectLink.Lost(target) }; continue }
                misses = 0; handoff = cur
                when (cur.state) {
                    "pending" -> link = ConnectLink.Pending(target)
                    "declined" -> { end("The television declined."); return@LaunchedEffect }
                    "expired" -> { end("The television didn’t answer."); return@LaunchedEffect }
                    "ended" -> { end("Finished on the television."); return@LaunchedEffect }
                    "cancelled", "returned" -> { end(null); return@LaunchedEffect }
                    "error" -> { end("The television couldn’t play it."); return@LaunchedEffect }
                    else -> link = ConnectLink.Active(target, cur.title, ((cur.positionSeconds ?: cur.startSeconds) * 1000).toLong(), ((cur.durationSeconds ?: 0.0) * 1000).toLong(), cur.state != "paused")
                }
            }
        }
    }
    private fun end(message: String?) { handoff = null; link = if (message == null) ConnectLink.Idle else ConnectLink.Ended(message) }

    override fun send(receiverId: String, playId: String, positionSeconds: Double) {
        val r = raw.firstOrNull { it.id == receiverId } ?: return
        target = r.name; link = ConnectLink.Pending(r.name)
        scope.launch {
            try { handoff = controller.handOff(r, playId, positionSeconds); misses = 0 }
            catch (e: CancellationException) { throw e } catch (_: Exception) { link = ConnectLink.Ended("Couldn’t reach ${r.name}.") }
        }
    }
    override fun playPause() { val h = handoff ?: return; val a = link as? ConnectLink.Active; scope.launch { runCatching { if (a?.playing == true) controller.pause(h) else controller.play(h) } } }
    override fun seekBy(deltaMs: Long) { val h = handoff ?: return; val a = link as? ConnectLink.Active ?: return; scope.launch { runCatching { controller.seek(h, ((a.positionMs + deltaMs) / 1000.0).coerceAtLeast(0.0)) } } }
    override suspend fun returnHere(): Double? {
        val h = handoff ?: run { link = ConnectLink.Idle; return null }
        val place = runCatching { controller.returnToThisDevice(h) }.getOrNull()
        handoff = null; link = ConnectLink.Idle
        return place?.positionSeconds
    }
    override fun cancel() { scope.launch { returnHere() } }
    override fun keepWaiting() { if (handoff != null) { misses = 0; link = ConnectLink.Pending(target) } }

    companion object {
        val DEFAULT_FAMILIES = listOf(
            ReceiverFamily("Google Cast", "Not available. It needs an App ID registered by the Home’s owner and has not been qualified on hardware.", "BLOCKED"),
            ReceiverFamily("DLNA", "Deferred. No date.", "DEFERRED"),
        )
    }
}
