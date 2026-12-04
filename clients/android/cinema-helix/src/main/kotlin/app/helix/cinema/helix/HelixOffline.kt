package app.helix.cinema.helix

import androidx.compose.runtime.*
import app.helix.android.OfflineHub
import app.helix.cinema.*
import app.helix.offline.Choice
import app.helix.offline.DownloadRecord
import app.helix.offline.DownloadStatus
import app.helix.offline.Reason
import app.helix.offline.SyncOutcome
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.launch

/**
 * Downloads over the Wave VI offline stack: [OfflineHub] (WorkManager transfer, leases from the Home, MediaVault
 * encryption at rest, offline progress queue and reconciliation). This class only maps its records to rows and its
 * settings to controls; it never invents a state. A title the Home will not offer for download (federated titles included)
 * shows that no download is offered.
 */
class HelixOffline(
    private val hub: OfflineHub,
    private val scope: CoroutineScope,
    private val viewer: String,
    private val source: HelixCinemaSource,
    override val supported: Boolean = true,
) : CinemaOffline {
    private var records by mutableStateOf<List<DownloadRecord>>(emptyList())
    private var outstanding by mutableStateOf<List<SyncOutcome.NeedsChoice>>(emptyList())
    private var hubNotice by mutableStateOf<String?>(null)
    private var used by mutableLongStateOf(0L)
    private var wifi by mutableStateOf(hub.wifiOnly)
    private var limit by mutableStateOf(hub.limitBytes)

    init {
        scope.launch { hub.items.collect { records = it; used = hub.usedBytes() } }
        scope.launch { hub.conflicts.collect { outstanding = it } }
        scope.launch { hub.notice.collect { hubNotice = it } }
        hub.refresh(); hub.syncProgress()
    }

    override val items: List<OfflineItem> get() = records.sortedByDescending { it.createdAt }.map(::row)
    override val usage: String get() = "USING ${bytes(used)}" + (limit?.let { " OF ${bytes(it)}" } ?: "") + " ON THIS DEVICE · PRIVATE TO ${viewer.uppercase()}"
    override val usedFraction: Float? get() = limit?.takeIf { it > 0 }?.let { (used.toFloat() / it).coerceIn(0f, 1f) }
    override val homeReachable: Boolean get() = source.homeState() != HomeState.Unreachable
    override val notice: String? get() = hubNotice
    override val conflicts: List<OfflineConflict> get() = outstanding.map { c ->
        val d = c.device; val h = c.home
        val dur = d.durationSeconds ?: h.duration_seconds ?: 0.0
        OfflineConflict(c.mediaItemId, (records.firstOrNull { it.mediaItemId == c.mediaItemId }?.title ?: source.title(c.mediaItemId)?.title ?: "This title").uppercase(),
            clockOf(d.positionSeconds), clockOf(h.position_seconds),
            if (dur > 0) (d.positionSeconds / dur).toFloat().coerceIn(0f, 1f) else 0f, if (dur > 0) (h.position_seconds / dur).toFloat().coerceIn(0f, 1f) else 0f)
    }
    override var wifiOnly: Boolean
        get() = wifi
        set(v) { hub.wifiOnly = v; wifi = v }
    override val limitOptions = LIMITS.map { it.first }
    override var limitIndex: Int
        get() = LIMITS.indexOfFirst { it.second == limit }.let { if (it < 0) LIMITS.lastIndex else it }
        set(i) { val b = LIMITS.getOrNull(i)?.second; hub.limitBytes = b; limit = b }
    override val defaultTier: String get() = hub.quality

    override fun itemFor(playId: String) = records.firstOrNull { it.mediaItemId == playId }?.let(::row)
    override suspend fun tiers(playId: String): List<OfflineTier> {
        val (options, estimate) = hub.offers(playId)
        if (estimate != null && !estimate.downloadable) return emptyList()
        return options.map { q ->
            val e = estimate?.tiers?.firstOrNull { it.id == q.id }
            val size = when { e?.actualBytes != null -> bytes(e.actualBytes!!); e?.estimatedBytes != null -> "≈ " + bytes(e.estimatedBytes!!); else -> "" }
            OfflineTier(q.id, q.label.ifBlank { q.id.replaceFirstChar(Char::uppercase) }, q.note.ifBlank { q.maxHeight?.let { "Up to ${it}p" } ?: "" }, size, q.available)
        }
    }
    override fun download(playId: String, title: String, tier: String) { hub.download(playId, title, tier) }
    override fun pause(key: String) = hub.pause(key)
    override fun resume(key: String) = hub.resume(key)
    override fun remove(key: String) = hub.remove(key)
    override fun resolve(key: String, keepDevice: Boolean) {
        outstanding.firstOrNull { it.mediaItemId == key }?.let { hub.resolveConflict(it, if (keepDevice) Choice.USE_THIS_DEVICE else Choice.KEEP_HOME) }
    }
    override fun refresh() { hub.refresh(); hub.syncProgress() }

    private fun row(r: DownloadRecord): OfflineItem = rowOf(r, source.titleIdForPlay(r.mediaItemId), System.currentTimeMillis())

    companion object {
        /** Maps one download record to its row. Pure, so every status and reason is covered by unit tests. */
        fun rowOf(r: DownloadRecord, titleId: String?, now: Long): OfflineItem {
            val q = r.quality.uppercase()
            val frac = if (r.sizeBytes > 0) (r.bytesDownloaded.toFloat() / r.sizeBytes).coerceIn(0f, 1f) else null
            val expired = r.status == DownloadStatus.COMPLETED && r.expiresAt != null && r.expiresAt!! < now
            val (status, caption, attention) = when {
                expired -> Triple(OfflineStatus.Expired, "PERMISSION ENDED · REACH YOUR HOME TO RENEW · $q", true)
                r.status == DownloadStatus.COMPLETED -> Triple(OfflineStatus.Available, "ON THIS DEVICE · $q · ${bytes(r.sizeBytes)}", false)
                r.status == DownloadStatus.PAUSED -> Triple(OfflineStatus.Paused, "PAUSED" + (frac?.let { " · ${(it * 100).toInt()}%" } ?: "") + (if (r.reason == Reason.WAITING_FOR_NETWORK) " · WAITING FOR WI-FI" else ""), false)
                r.status == DownloadStatus.FAILED -> Triple(OfflineStatus.Failed, "FAILED · " + failure(r.reason), true)
                r.reason == Reason.PREPARING -> Triple(OfflineStatus.Preparing, "PREPARING ON YOUR HOME · $q", false)
                r.status == DownloadStatus.DOWNLOADING || r.status == DownloadStatus.VERIFYING -> Triple(OfflineStatus.Downloading,
                    (if (r.status == DownloadStatus.VERIFYING) "CHECKING THE COPY" else "DOWNLOADING") + (if (r.sizeBytes > 0) " · ${bytes(r.bytesDownloaded)} OF ${bytes(r.sizeBytes)}" else "") + (frac?.let { " · ${(it * 100).toInt()}%" } ?: ""), false)
                else -> Triple(OfflineStatus.Waiting, "WAITING FOR YOUR HOME · $q" + (if (r.reason == Reason.WAITING_FOR_NETWORK) " · WAITING FOR WI-FI" else ""), true)
            }
            return OfflineItem(r.localId, r.mediaItemId, titleId, r.title, status, if (status == OfflineStatus.Available) 1f else frac, caption, attention)
        }

        private fun failure(reason: String?) = when (reason) {
            Reason.NOT_AUTHORIZED -> "YOUR HOME DID NOT ALLOW THIS DOWNLOAD"
            Reason.AUTHORIZATION_EXPIRED -> "PERMISSION ENDED"
            Reason.NO_SPACE -> "NOT ENOUGH SPACE ON THIS DEVICE"
            Reason.OVER_LIMIT -> "OVER YOUR STORAGE LIMIT"
            Reason.CORRUPT -> "THE COPY DID NOT CHECK OUT"
            Reason.STORAGE_FULL_HOME -> "YOUR HOME HAS NO ROOM TO PREPARE IT"
            Reason.PREPARE_FAILED -> "YOUR HOME COULD NOT PREPARE IT"
            Reason.FILE_MISSING -> "THE FILE IS MISSING"
            else -> "SOMETHING WENT WRONG"
        }

        private const val GB = 1024L * 1024 * 1024
        /** The same choices as the Wave VI Downloads settings, so a limit set in either place reads back exactly. */
        private val LIMITS = listOf("2 GB" to 2 * GB, "8 GB" to 8 * GB, "32 GB" to 32 * GB, "No limit" to null)
        fun bytes(b: Long): String = when {
            b >= GB -> "%.1f GB".format(b.toDouble() / GB)
            b >= 1024L * 1024 -> "${b / (1024 * 1024)} MB"
            else -> "${maxOf(0, b / 1024)} KB"
        }
        fun clockOf(sec: Double): String { val s = sec.toLong(); val h = s / 3600; val m = s % 3600 / 60; val x = s % 60; return if (h > 0) "%d:%02d:%02d".format(h, m, x) else "%d:%02d".format(m, x) }
    }
}
