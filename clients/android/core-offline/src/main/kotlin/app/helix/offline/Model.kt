package app.helix.offline

import kotlinx.serialization.Serializable

/** Lifecycle of one offline copy. Only [COMPLETED] copies are playable, and only while their authorization is current. */
enum class DownloadStatus { QUEUED, AUTHORIZING, DOWNLOADING, PAUSED, VERIFYING, COMPLETED, FAILED }

/** Why a download is not moving / not playable, in words the UI can map to copy. */
object Reason {
    const val WAITING_FOR_NETWORK = "waiting_for_network"
    const val USER_PAUSED = "user_paused"
    const val NOT_AUTHORIZED = "not_authorized"          // the Home refused (permission withdrawn, device revoked, federated)
    const val AUTHORIZATION_EXPIRED = "authorization_expired"
    const val NO_SPACE = "no_space"
    const val OVER_LIMIT = "storage_limit"
    const val CORRUPT = "verification_failed"
    const val SIGNED_OUT = "signed_out"
    const val FILE_MISSING = "file_missing"
    const val PREPARING = "preparing_on_home"           // the Home is preparing an optimized copy; the download starts when it is ready
    const val STORAGE_FULL_HOME = "home_storage_full"   // the Home has no room to prepare that quality
    const val PREPARE_FAILED = "prepare_failed"
    const val NEEDS_SECURING = "needs_securing"          // an older unencrypted copy that could not be encrypted yet (no room)
}

/**
 * One offline copy. Scoped to a household member ([profileId]) and a Home ([homeUrl]); the metadata is kept in the
 * app's private storage (optionally encrypted) and never in a shared directory.
 */
@Serializable
data class DownloadRecord(
    val localId: String,
    val profileId: String,
    val homeUrl: String,
    val mediaItemId: String,
    val title: String,
    val status: DownloadStatus = DownloadStatus.QUEUED,
    val reason: String? = null,
    val leaseId: String? = null,
    val sizeBytes: Long = 0,
    val sha256: String? = null,
    val bytesDownloaded: Long = 0,
    val fileUrl: String? = null,
    val expiresAt: Long? = null,
    val maxExpiresAt: Long? = null,
    val attempts: Int = 0,
    val createdAt: Long = 0,
    val completedAt: Long? = null,
    /** Revision of the Home's progress for this title when the copy was made / last synced. Basis for reconciliation. */
    val baseRevision: Int? = null,
    /** Wave VI: requested quality tier (`original`, `high`, `balanced`, `saver`). */
    val quality: String = "original",
    /** When a copy is being prepared on the Home: do not ask again before this time (epoch ms). */
    val nextPollAt: Long? = null,
    /** Wave VI: tracks of this copy (ids match the streaming engine) and the subtitle files saved with it. */
    val audioTracks: List<OfflineAudioTrack> = emptyList(),
    val subtitleTracks: List<OfflineSubtitleTrack> = emptyList(),
    /** Subtitle/audio tracks the Home reported but that cannot be used offline, with the reason (for honest UI copy). */
    val unsupportedTracks: List<UnsupportedTrack> = emptyList(),
)

@Serializable
data class Lease(
    val leaseId: String, val mediaItemId: String, val quality: String = "original", val sizeBytes: Long, val sha256: String,
    val issuedAt: Long, val expiresAt: Long, val maxExpiresAt: Long, val renewAfter: Long = 0, val state: String = "active",
    val fileUrl: String? = null,
)

@Serializable data class OfflineAudioTrack(val id: String, val language: String? = null, val title: String? = null, val channels: Int? = null, val isDefault: Boolean = false, val offlineIndex: Int = 0)
/** A subtitle saved with the copy as WebVTT in app-private storage ([fileName] is relative to the member's directory). */
@Serializable data class OfflineSubtitleTrack(val id: String, val language: String? = null, val title: String? = null, val isDefault: Boolean = false, val isForced: Boolean = false, val isHearingImpaired: Boolean = false, val fileName: String)
@Serializable data class UnsupportedTrack(val id: String, val kind: String, val language: String? = null, val reason: String)

@Serializable data class LeaseAudioTrack(val id: String, val language: String? = null, val title: String? = null, val channels: Int? = null, val isDefault: Boolean = false, val availableOffline: Boolean = true, val offlineIndex: Int? = null, val unsupportedReason: String? = null)
@Serializable data class LeaseSubtitleTrack(val id: String, val language: String? = null, val title: String? = null, val isDefault: Boolean = false, val isForced: Boolean = false, val isHearingImpaired: Boolean = false, val availableOffline: Boolean = false, val unsupportedReason: String? = null)
@Serializable data class LeaseTracks(val leaseId: String = "", val audio: List<LeaseAudioTrack> = emptyList(), val subtitles: List<LeaseSubtitleTrack> = emptyList())
@Serializable data class SubtitlePayload(val id: String, val language: String? = null, val format: String = "webvtt", val vtt: String)

/** Which tracks the viewer prefers, kept per member. [subtitleMode] OFF shows none; FORCED_ONLY only forced ones; ON the preferred language. */
enum class SubtitleMode { OFF, FORCED_ONLY, ON }
@Serializable data class TrackPreferences(val audioLanguage: String? = null, val subtitleLanguage: String? = null, val subtitleMode: SubtitleMode = SubtitleMode.FORCED_ONLY)

/** Result of asking the Home for a download: a lease now, or "being prepared" for optimized qualities. */
sealed class AuthorizeOutcome {
    data class Ready(val lease: Lease) : AuthorizeOutcome()
    data class Preparing(val artifactId: String, val retryAfterSeconds: Int) : AuthorizeOutcome()
}

/** Wire shape of `POST /downloads/authorize`: a lease (200) or `{state:"preparing"}` (202). */
@Serializable
data class AuthorizeReply(
    val state: String = "active", val artifactId: String? = null, val retryAfterSeconds: Int = 10,
    val leaseId: String? = null, val mediaItemId: String? = null, val quality: String = "original", val sizeBytes: Long = 0, val sha256: String = "",
    val issuedAt: Long = 0, val expiresAt: Long = 0, val maxExpiresAt: Long = 0, val renewAfter: Long = 0, val fileUrl: String? = null,
) {
    fun toOutcome(): AuthorizeOutcome =
        if (state == "preparing" && artifactId != null) AuthorizeOutcome.Preparing(artifactId, retryAfterSeconds.coerceIn(2, 120))
        else AuthorizeOutcome.Ready(Lease(leaseId!!, mediaItemId ?: "", quality, sizeBytes, sha256, issuedAt, expiresAt, maxExpiresAt, renewAfter, state, fileUrl))
}

@Serializable data class QualityOption(val id: String, val label: String = "", val available: Boolean = true, val maxHeight: Int? = null, val note: String = "")
@Serializable data class TierEstimate(val id: String, val estimatedBytes: Long? = null, val ready: Boolean = false, val actualBytes: Long? = null)
@Serializable data class DownloadEstimate(val downloadable: Boolean = false, val tiers: List<TierEstimate> = emptyList())

@Serializable data class AuthorizeBody(val mediaItemId: String, val quality: String = "original")
@Serializable data class Released(val released: Boolean = true)
@Serializable data class DownloadCapabilities(val enabled: Boolean = true, val federatedDownloads: Boolean = false, val notice: String = "", val qualities: List<QualityOption> = emptyList())

/** Storage rules. [maxTotalBytes] caps all offline copies of a profile; [reserveFreeBytes] is left free on the device. */
data class StoragePolicy(val maxTotalBytes: Long? = null, val reserveFreeBytes: Long = 512L * 1024 * 1024, val maxAttempts: Int = 3)

/** What happens to a profile's offline copies when that member signs out of the app. */
enum class SignOutPolicy { DELETE_DOWNLOADS, KEEP_DOWNLOADS }
