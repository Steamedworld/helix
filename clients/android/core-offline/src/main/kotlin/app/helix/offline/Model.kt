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
)

@Serializable
data class Lease(
    val leaseId: String, val mediaItemId: String, val quality: String = "original", val sizeBytes: Long, val sha256: String,
    val issuedAt: Long, val expiresAt: Long, val maxExpiresAt: Long, val renewAfter: Long = 0, val state: String = "active",
    val fileUrl: String? = null,
)

@Serializable data class AuthorizeBody(val mediaItemId: String, val quality: String = "original")
@Serializable data class Released(val released: Boolean = true)
@Serializable data class DownloadCapabilities(val enabled: Boolean = true, val federatedDownloads: Boolean = false, val notice: String = "")

/** Storage rules. [maxTotalBytes] caps all offline copies of a profile; [reserveFreeBytes] is left free on the device. */
data class StoragePolicy(val maxTotalBytes: Long? = null, val reserveFreeBytes: Long = 512L * 1024 * 1024, val maxAttempts: Int = 3)

/** What happens to a profile's offline copies when that member signs out of the app. */
enum class SignOutPolicy { DELETE_DOWNLOADS, KEEP_DOWNLOADS }
