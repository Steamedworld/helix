package app.helix.cast

import app.helix.model.HelixJson
import app.helix.network.ApiException
import app.helix.network.HelixHttp
import kotlinx.coroutines.delay
import kotlinx.serialization.Serializable
import kotlinx.serialization.builtins.ListSerializer

@Serializable data class ActivePlayback(val state: String, val title: String = "")
/** Wave VI: [kind] is "helix_tv" for native receivers; the extra fields arrive with `?details=1` and default safely for older Homes. */
@Serializable data class Receiver(
    val id: String, val name: String, val platform: String = "android_tv", val autoAccept: Boolean = false,
    val kind: String = "helix_tv", val deviceType: String = "television", val available: Boolean = true,
    val confirmation: String = if (autoAccept) "automatic" else "on_screen",
    val capabilities: List<String> = emptyList(), val activePlayback: ActivePlayback? = null,
)
/** What a receiver family can do on this Home. Google Cast is optional and needs an owner-registered App ID; DLNA is deferred. */
@Serializable data class AdapterStatus(val kind: String, val state: String, val implemented: Boolean = false, val qualifiedOnHardware: Boolean = false, val note: String = "", val blocker: String? = null)
@Serializable data class Command(val seq: Int, val type: String? = null, val value: Double? = null)
@Serializable data class Handoff(
    val id: String, val mediaItemId: String, val state: String, val startSeconds: Double = 0.0,
    val audioLanguage: String? = null, val subtitleLanguage: String? = null,
    val positionSeconds: Double? = null, val durationSeconds: Double? = null, val expiresAt: Long = 0, val command: Command? = null,
    val title: String = "", val controllerName: String = "",
)
@Serializable data class Inbox(val receiver: Boolean = false, val autoAccept: Boolean = false, val handoffs: List<Handoff> = emptyList())
@Serializable data class ReturnPlace(val positionSeconds: Double, val confirmed: Boolean)
@Serializable private data class Enable(val enabled: Boolean, val autoAccept: Boolean = false)
@Serializable private data class Start(val receiverId: String, val mediaItemId: String, val positionSeconds: Double, val audioLanguage: String? = null, val subtitleLanguage: String? = null)
@Serializable private data class Respond(val accept: Boolean)
@Serializable private data class Status(val state: String, val positionSeconds: Double? = null, val durationSeconds: Double? = null)
@Serializable private data class Cmd(val type: String, val value: Double? = null)
@Serializable private data class Enabled(val enabled: Boolean = false)

interface CastApi {
    suspend fun setReceiver(enabled: Boolean, autoAccept: Boolean)
    suspend fun receivers(): List<Receiver>
    suspend fun receiverDetails(includeUnavailable: Boolean = false): List<Receiver> = receivers()
    suspend fun adapters(): List<AdapterStatus> = emptyList()
    suspend fun start(receiverId: String, mediaItemId: String, positionSeconds: Double, audio: String?, subtitle: String?): Handoff
    suspend fun inbox(): Inbox
    suspend fun get(id: String): Handoff
    suspend fun respond(id: String, accept: Boolean): Handoff
    suspend fun status(id: String, state: String, position: Double?, duration: Double?): Handoff
    suspend fun command(id: String, type: String, value: Double? = null): Handoff
    suspend fun returnHere(id: String): ReturnPlace
}

class HttpCastApi(private val http: HelixHttp) : CastApi {
    private fun body(s: String) = s
    override suspend fun setReceiver(enabled: Boolean, autoAccept: Boolean) { http.post("api/v1/cast/receiver", HelixJson.encodeToString(Enable.serializer(), Enable(enabled, autoAccept)), Enabled.serializer()) }
    override suspend fun receivers() = http.get("api/v1/cast/receivers", ListSerializer(Receiver.serializer()))
    // Query parameters go in the map: written into the path they are escaped and the Home answers 404.
    override suspend fun receiverDetails(includeUnavailable: Boolean) = http.get("api/v1/cast/receivers", ListSerializer(Receiver.serializer()),
        if (includeUnavailable) mapOf("details" to "1", "includeUnavailable" to "1") else mapOf("details" to "1"))
    override suspend fun adapters() = http.get("api/v1/cast/adapters", ListSerializer(AdapterStatus.serializer()))
    override suspend fun start(receiverId: String, mediaItemId: String, positionSeconds: Double, audio: String?, subtitle: String?) =
        http.post("api/v1/cast/handoffs", HelixJson.encodeToString(Start.serializer(), Start(receiverId, mediaItemId, positionSeconds, audio, subtitle)), Handoff.serializer())
    override suspend fun inbox() = http.get("api/v1/cast/inbox", Inbox.serializer())
    override suspend fun get(id: String) = http.get("api/v1/cast/handoffs/$id", Handoff.serializer())
    override suspend fun respond(id: String, accept: Boolean) = http.post("api/v1/cast/handoffs/$id/respond", HelixJson.encodeToString(Respond.serializer(), Respond(accept)), Handoff.serializer())
    override suspend fun status(id: String, state: String, position: Double?, duration: Double?) =
        http.post("api/v1/cast/handoffs/$id/status", HelixJson.encodeToString(Status.serializer(), Status(state, position, duration)), Handoff.serializer())
    override suspend fun command(id: String, type: String, value: Double?) = http.post("api/v1/cast/handoffs/$id/command", HelixJson.encodeToString(Cmd.serializer(), Cmd(type, value)), Handoff.serializer())
    override suspend fun returnHere(id: String) = http.post("api/v1/cast/handoffs/$id/return", "{}", ReturnPlace.serializer())
}

/** Controller side (phone/tablet). Nothing starts on a TV without the receiver accepting (or its owner's explicit auto-accept). */
class CastController(private val api: CastApi) {
    suspend fun receivers(): List<Receiver> = api.receivers()
    /** Picker list with availability and active playback; unavailable TVs are shown (greyed) rather than hidden. */
    suspend fun pickerReceivers(): List<Receiver> = api.receiverDetails(includeUnavailable = true)
    suspend fun adapters(): List<AdapterStatus> = api.adapters()
    /** [positionSeconds] must be the viewer's CONFIRMED position. The caller pauses its own player when the handoff is accepted. */
    suspend fun handOff(receiver: Receiver, mediaItemId: String, positionSeconds: Double, audio: String? = null, subtitle: String? = null) = api.start(receiver.id, mediaItemId, positionSeconds, audio, subtitle)
    suspend fun play(h: Handoff) = api.command(h.id, "play")
    suspend fun pause(h: Handoff) = api.command(h.id, "pause")
    suspend fun seek(h: Handoff, seconds: Double) = api.command(h.id, "seek", seconds)
    suspend fun status(h: Handoff) = api.get(h.id)
    /** "Disconnect": the TV stops; the phone keeps the place the TV last confirmed. */
    suspend fun returnToThisDevice(h: Handoff): ReturnPlace = api.returnHere(h.id)
}

/** What the TV's real player must offer. */
interface ReceiverPlayer {
    suspend fun load(mediaItemId: String, startSeconds: Double, audioLanguage: String?, subtitleLanguage: String?)
    fun play(); fun pause(); fun seekTo(seconds: Double); fun stop()
    val positionSeconds: Double; val durationSeconds: Double?; val isPlaying: Boolean; val ended: Boolean; val failed: Boolean
}

/** Receiver side (Helix TV). Plays with ITS OWN session and permissions; applies controller commands exactly once, in order. */
class CastReceiver(private val api: CastApi, private val player: ReceiverPlayer) {
    private var lastSeq = 0
    suspend fun enable(autoAccept: Boolean = false) = api.setReceiver(true, autoAccept)
    suspend fun disable() = api.setReceiver(false, false)
    /** Heartbeat + pending handoffs. [Inbox.autoAccept] is the owner's explicit setting; otherwise show a confirmation. */
    suspend fun poll(): Inbox = api.inbox()
    suspend fun decline(h: Handoff) { api.respond(h.id, false) }
    suspend fun accept(h: Handoff): Handoff {
        val a = api.respond(h.id, true)
        lastSeq = 0
        player.load(h.mediaItemId, h.startSeconds, h.audioLanguage, h.subtitleLanguage); player.play()
        return a
    }
    /** One reporting round. Returns false when the handoff is over (stopped, returned, revoked or the media ended/failed). */
    suspend fun tick(h: Handoff): Boolean {
        val state = when { player.failed -> "error"; player.ended -> "ended"; player.isPlaying -> "playing"; else -> "paused" }
        val answer = try { api.status(h.id, state, player.positionSeconds, player.durationSeconds) }
        catch (e: ApiException.Client) { if (e.status == 410) { player.stop(); return false } else throw e }
        val c = answer.command
        if (c != null && c.seq > lastSeq) {
            lastSeq = c.seq
            when (c.type) { "play" -> player.play(); "pause" -> player.pause(); "seek" -> c.value?.let { player.seekTo(it) }; "stop" -> { player.stop(); return false } }
        }
        return state != "ended" && state != "error" && answer.state in setOf("accepted", "playing", "paused")
    }
    suspend fun run(h: Handoff, intervalMs: Long = 1_000) { while (tick(h)) delay(intervalMs) }
}
