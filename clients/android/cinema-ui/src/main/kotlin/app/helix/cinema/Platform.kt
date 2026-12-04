package app.helix.cinema

import androidx.compose.runtime.Composable
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Modifier

/*
 * Platform contracts beyond media metadata. :cinema-ui renders them and never simulates behind them: production supplies
 * implementations over the Wave VI platform (:cinema-helix), design review supplies demonstration ones (:cinema-demo, debug
 * only). When a host supplies none, screens show that the capability is unavailable here.
 */

// ── Screening ────────────────────────────────────────────────────────────────────────────────────

sealed interface ScreeningPhase {
    data object Preparing : ScreeningPhase
    data class Active(val playing: Boolean, val buffering: Boolean) : ScreeningPhase
    data object Ended : ScreeningPhase
    data class Failed(val message: String, val canRetry: Boolean) : ScreeningPhase
    /** The copy stopped working; [options] are other copies that continue from [resumeLabel]. */
    data class SwitchOffer(val message: String, val resumeLabel: String, val options: List<String>) : ScreeningPhase
}

data class TrackChoice(val id: String, val label: String, val selected: Boolean = false, val available: Boolean = true, val note: String? = null)

interface ScreeningSession {
    val phase: ScreeningPhase
    val positionMs: Long
    val durationMs: Long
    /** The Home's title for what is playing (an episode title, for example); null until known. */
    val title: String?
    /** Where the picture comes from, in words: "This Home", "On this device". */
    val sourceLabel: String
    val offline: Boolean
    val audio: List<TrackChoice>
    val subtitles: List<TrackChoice>
    val qualities: List<TrackChoice> get() = emptyList()
    /** Another device moved this title's place; the viewer chooses which to keep. Null otherwise. */
    val conflictAtMs: Long?
    /** The next episode's media id when there is one. */
    val nextPlayId: String?
    /** Review builds draw a fixed frame and a clock; production never sets this. */
    /** A label the implementation shows on the picture (review builds mark simulated playback); null in production. */
    val badge: String? get() = null
    /** True when the viewing was ended from elsewhere (for example, the phone that handed it here took it back): the screen leaves. */
    val closed: Boolean get() = false

    fun begin()
    fun playPause()
    fun seekTo(ms: Long)
    fun seekBy(deltaMs: Long)
    fun selectAudio(id: String)
    fun selectSubtitle(id: String?)
    fun selectQuality(id: String) {}
    fun retry()
    fun switchTo(index: Int)
    fun adoptOther()
    fun keepMine()
    /** Saves the confirmed place and stops. Called when the viewer leaves. */
    suspend fun finish()

    @Composable fun Surface(modifier: Modifier)
}

interface CinemaScreening {
    /**
     * One session per viewing; it outlives rotation and window resizing. [playId] is the media item that plays,
     * [startSeconds] a place to start from (a handoff, a return from the television); null resumes from the Home.
     */
    @Composable fun session(playId: String, titleId: String, startSeconds: Double?): ScreeningSession
}

val LocalScreening = staticCompositionLocalOf<CinemaScreening?> { null }

// ── Offline ──────────────────────────────────────────────────────────────────────────────────────

enum class OfflineStatus { Waiting, Preparing, Downloading, Paused, Available, Failed, Expired }

data class OfflineItem(
    val key: String, val playId: String, val titleId: String?, val title: String, val status: OfflineStatus,
    /** 0..1 transfer progress; null when it cannot be known yet. */
    val fraction: Float?, val caption: String, val attention: Boolean = false,
    /** Saved place within the copy (0..1), shown on finished downloads. */
    val watched: Float? = null,
)

data class OfflineTier(val id: String, val name: String, val spec: String, val size: String, val available: Boolean = true)
data class OfflineConflict(val key: String, val label: String, val deviceLabel: String, val homeLabel: String, val deviceFraction: Float, val homeFraction: Float)

interface CinemaOffline {
    /** False where this platform keeps no media (television): screens say so instead of offering downloads. */
    val supported: Boolean
    val items: List<OfflineItem>
    /** "Using 4.2 GB on this phone · private to Ann"; null when unknown. */
    val usage: String?
    val usedFraction: Float?
    /** False when the Home could not be reached the last time it was asked. */
    val homeReachable: Boolean
    val notice: String?
    val conflicts: List<OfflineConflict>
    var wifiOnly: Boolean
    val limitOptions: List<String>
    var limitIndex: Int
    /** The tier a new download uses unless the viewer picks another. */
    val defaultTier: String

    fun itemFor(playId: String): OfflineItem?
    /** What the Home can offer for a title; empty when it cannot be asked. */
    suspend fun tiers(playId: String): List<OfflineTier>
    fun download(playId: String, title: String, tier: String)
    fun pause(key: String)
    fun resume(key: String)
    fun remove(key: String)
    fun resolve(key: String, keepDevice: Boolean)
    fun refresh() {}
    /** A line under the list (review builds label themselves here). */
    val footnote: String? get() = null
}

val LocalOffline = staticCompositionLocalOf<CinemaOffline?> { null }

// ── Helix Connect ────────────────────────────────────────────────────────────────────────────────

data class ConnectReceiver(val id: String, val name: String, val ready: Boolean, val status: String)
/** Other receiver families and their honest state (Google Cast blocked, DLNA deferred). */
data class ReceiverFamily(val name: String, val note: String, val tag: String)

sealed interface ConnectLink {
    data object Idle : ConnectLink
    data class Pending(val receiver: String) : ConnectLink
    data class Active(val receiver: String, val title: String, val positionMs: Long, val durationMs: Long, val playing: Boolean) : ConnectLink
    data class Lost(val receiver: String) : ConnectLink
    data class Ended(val message: String) : ConnectLink
}

interface CinemaConnect {
    val receivers: List<ConnectReceiver>
    val families: List<ReceiverFamily>
    val link: ConnectLink
    /** Words for the state of the receiver list (loading, the Home's refusal); null when the list is current. */
    val status: String?
    /** A label appended to Helix Connect headings (review builds mark the simulation); null in production. */
    val badge: String? get() = null
    /** Review only: the label of a control that calls [simulateLoss]; null in production, where the control does not exist. */
    val lossControl: String? get() = null
    fun refresh()
    /** Asks a receiver to play [playId] from [positionSeconds], the viewer's confirmed place. Nothing starts until the television accepts. */
    fun send(receiverId: String, playId: String, positionSeconds: Double)
    fun playPause()
    fun seekBy(deltaMs: Long)
    /** Stops the television and returns the place it last confirmed (seconds), or null. */
    suspend fun returnHere(): Double?
    fun cancel()
    /** Review only: pretend the television went away. */
    fun simulateLoss() {}
    /** After a lost connection: ask the same television again. */
    fun keepWaiting() {}
    /** Composed while a Connect screen is visible: lets an implementation poll or animate for as long as it is shown. */
    @Composable fun Drive() {}

    // Receiving side (televisions). Null / no-ops on devices that only send.
    /** Whether this device accepts playback from the member's other devices; null when it can't receive at all. */
    val receiving: Boolean? get() = null
    fun setReceiving(on: Boolean) {}
    /** A request from another device to play here, waiting for an answer on screen. */
    val incoming: IncomingHandoff? get() = null
    /** Accepting returns where to start; the host opens the player there. */
    fun answer(accept: Boolean): IncomingHandoff? = null
    /** Composed for as long as the receiving device's main screens are up: checks for requests. */
    @Composable fun Listen() {}
}

data class IncomingHandoff(val id: String, val from: String, val title: String, val playId: String, val startSeconds: Double, val automatic: Boolean = false)

val LocalConnect = staticCompositionLocalOf<CinemaConnect?> { null }
