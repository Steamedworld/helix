package app.helix.cinema.demo

import androidx.compose.runtime.*
import app.helix.cinema.*
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

/*
 * DEMONSTRATION downloads for design review (debug only). Nothing is transferred or stored: rows come from the review
 * fixtures and a timer moves the progress bar.
 */

private val DEMO_TIERS = listOf(
    OfflineTier("original", "Original", "4K HDR · exactly as stored", "≈ 38 GB"),
    OfflineTier("high", "High", "Up to 1080p · prepared on your Home first", "≈ 5.6 GB"),
    OfflineTier("balanced", "Balanced", "Up to 720p · prepared on your Home first", "≈ 2.4 GB"),
    OfflineTier("saver", "Storage saver", "Up to 480p · prepared on your Home first", "≈ 900 MB"),
)

/**
 * [scenario] reproduces one review state of the Downloads screen ("waiting", "preparing", "downloading", "paused",
 * "available", "expiring", "failed", "unreachable"); null shows the fixture leases. [conflict] adds the two-places card.
 */
class DemoOffline(
    private val source: CinemaSource,
    private val scope: CoroutineScope? = null,
    scenario: String? = null,
    reachable: Boolean = true,
    conflict: Boolean = false,
) : CinemaOffline {
    override val supported = true
    private val rows = mutableStateListOf<OfflineItem>().apply { addAll(initial(scenario, conflict)) }
    override val items: List<OfflineItem> get() = rows
    override val usage = "USING 43 GB OF 64 GB ON THIS PHONE · PRIVATE TO INES"
    override val usedFraction = 43f / 64f
    override var homeReachable by mutableStateOf(reachable && scenario != "unreachable")
    override val notice: String? = if (scenario == "expiring") "One download’s permission ends in 2 days. Open Helix on the same network as your Home to renew it." else null
    private var conflictOpen by mutableStateOf(conflict)
    override val conflicts get() = if (conflictOpen) listOf(OfflineConflict("meridian-s1e2", "MERIDIAN S1 E2", "31:05", "12:40", .65f, .26f)) else emptyList()
    override var wifiOnly by mutableStateOf(true)
    override val limitOptions = listOf("16 GB", "32 GB", "64 GB", "No limit")
    override var limitIndex by mutableIntStateOf(1)
    override val defaultTier = "balanced"
    override val footnote = "Demonstration states. Nothing here is downloading."

    override fun itemFor(playId: String) = rows.firstOrNull { it.playId == playId }
    override suspend fun tiers(playId: String) = DEMO_TIERS
    override fun download(playId: String, title: String, tier: String) {
        val t = DEMO_TIERS.first { it.id == tier }
        rows.removeAll { it.playId == playId }
        rows += OfflineItem("dl-$playId", playId, playId, title, OfflineStatus.Downloading, .03f, "DOWNLOADING · ${t.name.uppercase()} · ${t.size} · SIMULATED")
        tick("dl-$playId")
    }
    private fun tick(key: String) {
        scope?.launch {
            while (true) {
                delay(900)
                val i = rows.indexOfFirst { it.key == key }; if (i < 0) return@launch
                val r = rows[i]; if (r.status != OfflineStatus.Downloading) return@launch
                val f = minOf(1f, (r.fraction ?: 0f) + .09f)
                rows[i] = if (f >= 1f) r.copy(status = OfflineStatus.Available, fraction = 1f, caption = "ON THIS PHONE · SIMULATED") else r.copy(fraction = f)
                if (f >= 1f) return@launch
            }
        }
    }
    override fun pause(key: String) = update(key) { it.copy(status = OfflineStatus.Paused, caption = "PAUSED · ${pct(it)}% · RESUMES ON WI-FI") }
    override fun resume(key: String) { update(key) { it.copy(status = OfflineStatus.Downloading, caption = "DOWNLOADING · ${pct(it)}%") }; tick(key) }
    override fun remove(key: String) { rows.removeAll { it.key == key } }
    override fun resolve(key: String, keepDevice: Boolean) { conflictOpen = false }
    private fun pct(i: OfflineItem) = ((i.fraction ?: 0f) * 100).toInt()
    private fun update(key: String, f: (OfflineItem) -> OfflineItem) { val i = rows.indexOfFirst { it.key == key }; if (i >= 0) rows[i] = f(rows[i]) }

    private fun row(titleId: String, status: OfflineStatus, fraction: Float?, caption: String, attention: Boolean = false, episode: String? = null, watched: Float? = null) =
        OfflineItem("demo-$titleId-${status.name}", titleId, titleId, (source.title(titleId)?.title ?: titleId) + (episode?.let { " · $it" } ?: ""), status, fraction, caption, attention, watched)

    private fun initial(scenario: String?, conflict: Boolean): List<OfflineItem> = when (scenario) {
        "waiting" -> listOf(row("nine", OfflineStatus.Waiting, 0f, "WAITING FOR YOUR HOME TO PREPARE · HIGH · 5.4 GB", attention = true))
        "preparing" -> listOf(row("nine", OfflineStatus.Preparing, null, "PREPARING ON YOUR HOME · HIGH · ABOUT 6 MIN"))
        "downloading" -> listOf(row("nine", OfflineStatus.Downloading, .42f, "DOWNLOADING · 2.3 OF 5.4 GB · 42%"))
        "paused" -> listOf(row("nine", OfflineStatus.Paused, .42f, "PAUSED · 42% · RESUMES ON WI-FI"))
        "failed" -> listOf(row("nine", OfflineStatus.Failed, .42f, "FAILED · NOT ENOUGH SPACE ON THIS PHONE", attention = true))
        "expiring" -> listOf(row("kite", OfflineStatus.Available, 1f, "RENEW WITHIN 2 DAYS · BALANCED · 1.1 GB · REACH YOUR HOME TO RENEW", attention = true, watched = 1f), row("perihelion", OfflineStatus.Available, 1f, "RESUME FROM 1:19:22 · ORIGINAL · 38 GB", watched = .62f))
        "unreachable", "available" -> listOf(row("perihelion", OfflineStatus.Available, 1f, "RESUME FROM 1:19:22 · ORIGINAL · 38 GB", watched = .62f), row("harbour", OfflineStatus.Available, 1f, "RESUME FROM 0:17:41 · STORAGE SAVER · 400 MB", episode = "S1 E3", watched = .34f))
        else -> source.leases().filter { it.deviceId == "pixel" || (conflict && it.deviceId == "tab") }.map { l ->
            val done = l.state == LeaseState.Done
            val status = when (l.state) { LeaseState.Done -> OfflineStatus.Available; LeaseState.Paused -> OfflineStatus.Paused; LeaseState.Failed -> OfflineStatus.Failed; LeaseState.Active -> OfflineStatus.Downloading; LeaseState.Queued -> OfflineStatus.Waiting }
            val cap = when {
                !done -> (if (status == OfflineStatus.Paused) "PAUSED" else "WAITING FOR YOUR HOME") + " · HIGH · ${l.size}"
                l.expiring -> "RENEW WITHIN 2 DAYS · BALANCED · ${l.size}"
                l.thread == LeaseThread.Conflict -> "TWO PLACES · CHOOSE ABOVE · HIGH · ${l.size}"
                l.thread == LeaseThread.Pending -> "RESUME FROM 0:17:41 · STORAGE SAVER · 400 MB"
                else -> "RESUME FROM 1:19:22 · ORIGINAL · ${l.size}"
            }
            OfflineItem("lease-${l.deviceId}-${l.titleId}", l.titleId, l.titleId, (source.title(l.titleId)?.title ?: l.titleId) + (l.episodeLabel?.let { " · " + it.substringBefore(" ·") } ?: ""),
                status, if (done) 1f else (l.downloadPct ?: 0) / 100f, cap, attention = l.expiring || l.thread == LeaseThread.Conflict || (!done && status != OfflineStatus.Paused), watched = if (done) l.pct / 100f else null)
        }
    }
}

/** Demonstration Helix Connect: a fixture receiver list and a timed handshake. Labelled as simulated on screen. */
class DemoConnect(private val source: CinemaSource) : CinemaConnect {
    override val receivers get() = source.devices().filter { it.receiver != null }.map { ConnectReceiver(it.id, it.name, it.receiver == "ready", when (it.receiver) { "ready" -> "Ready to receive"; "off" -> "Receiving is switched off on the television"; else -> "Not reachable" }) }
    override val families = listOf(ReceiverFamily("Google Cast", "Optional. Not built and not qualified; Helix will never require it.", "NOT AVAILABLE"), ReceiverFamily("DLNA", "Deferred. No date.", "DEFERRED"))
    override var link by mutableStateOf<ConnectLink>(ConnectLink.Idle)
    override val status: String? = null
    override val badge = "SIMULATED"
    override val lossControl = "DEMO · LOSE CONNECTION"
    private var pending: Triple<String, String, Long>? = null
    @Composable override fun Drive() {
        val svc = LocalCinemaServices.current
        val l = link
        LaunchedEffect(l) {
            when (l) {
                is ConnectLink.Pending -> { svc.connectHandshake(); pending?.let { (r, id, pos) -> val t = source.title(id); link = ConnectLink.Active(r, t?.title ?: id, pos, maxOf(60, (t?.runtimeMin ?: 1) * 60) * 1000L, true) } }
                is ConnectLink.Active -> if (l.playing && l.positionMs < l.durationMs) { svc.playbackTick(); (link as? ConnectLink.Active)?.let { link = it.copy(positionMs = it.positionMs + 1000) } }
                else -> {}
            }
        }
    }
    override fun refresh() {}
    override fun send(receiverId: String, playId: String, positionSeconds: Double) {
        val name = receivers.firstOrNull { it.id == receiverId }?.name ?: receiverId
        pending = Triple(name, playId, (positionSeconds * 1000).toLong()); link = ConnectLink.Pending(name)
    }
    override fun playPause() { (link as? ConnectLink.Active)?.let { link = it.copy(playing = !it.playing) } }
    override fun seekBy(deltaMs: Long) { (link as? ConnectLink.Active)?.let { link = it.copy(positionMs = (it.positionMs + deltaMs).coerceIn(0, it.durationMs)) } }
    override suspend fun returnHere(): Double? { val a = link as? ConnectLink.Active; link = ConnectLink.Idle; return a?.positionMs?.div(1000.0) }
    override fun cancel() { link = ConnectLink.Idle }
    override fun simulateLoss() { (link as? ConnectLink.Active)?.let { link = ConnectLink.Lost(it.receiver) } }
    override fun keepWaiting() { (link as? ConnectLink.Lost)?.let { l -> pending?.let { (r, id, pos) -> link = ConnectLink.Pending(r) } } }
}

/** The demonstration platform behind the review activities and screenshot tests: one place to switch review states. */
class DemoPlatform(private val source: CinemaSource, private val scope: CoroutineScope? = null) {
    var offline by mutableStateOf(DemoOffline(source, scope))
    val screening = DemoScreening(source)
    val connect = DemoConnect(source)
    var online by mutableStateOf(true); private set

    /** A Downloads review state (see [DemoOffline]); null shows the fixture leases. */
    fun downloads(scenario: String? = null, conflict: Boolean = false) { offline = DemoOffline(source, scope, scenario, online, conflict) }
    fun goOnline(on: Boolean) { online = on; offline.homeReachable = on; source.setHomeState(if (on) HomeState.Normal else HomeState.Unreachable) }

    @Composable
    fun Provide(content: @Composable () -> Unit) =
        CompositionLocalProvider(LocalScreening provides screening, LocalOffline provides offline, LocalConnect provides connect, content = content)
}
