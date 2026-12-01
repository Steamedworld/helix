package app.helix.offline

import app.helix.model.HelixJson
import app.helix.network.HelixHttp
import kotlinx.serialization.builtins.ListSerializer

/** Lease endpoints of the Home (`/api/v1/downloads`). All are native-device-session only. */
interface LeaseApi {
    suspend fun capabilities(): DownloadCapabilities
    suspend fun authorize(mediaItemId: String, quality: String = "original"): Lease
    /** Like [authorize], but an optimized quality may answer "being prepared" instead of a lease. */
    suspend fun authorizeOrPrepare(mediaItemId: String, quality: String = "original"): AuthorizeOutcome = AuthorizeOutcome.Ready(authorize(mediaItemId, quality))
    suspend fun estimate(mediaItemId: String): DownloadEstimate = DownloadEstimate()
    suspend fun tracks(leaseId: String): LeaseTracks = LeaseTracks()
    suspend fun subtitle(leaseId: String, streamId: String): SubtitlePayload = throw UnsupportedOperationException("subtitles")
    suspend fun renew(leaseId: String): Lease
    suspend fun release(leaseId: String)
    suspend fun leases(): List<Lease>
}

class HttpLeaseApi(private val http: HelixHttp) : LeaseApi {
    override suspend fun capabilities() = http.get("api/v1/downloads/capabilities", DownloadCapabilities.serializer())
    override suspend fun authorize(mediaItemId: String, quality: String) =
        http.post("api/v1/downloads/authorize", HelixJson.encodeToString(AuthorizeBody.serializer(), AuthorizeBody(mediaItemId, quality)), Lease.serializer())
    override suspend fun authorizeOrPrepare(mediaItemId: String, quality: String): AuthorizeOutcome =
        http.post("api/v1/downloads/authorize", HelixJson.encodeToString(AuthorizeBody.serializer(), AuthorizeBody(mediaItemId, quality)), AuthorizeReply.serializer()).toOutcome()
    override suspend fun estimate(mediaItemId: String) =
        http.get("api/v1/downloads/estimate?mediaItemId=${java.net.URLEncoder.encode(mediaItemId, "UTF-8")}", DownloadEstimate.serializer())
    override suspend fun tracks(leaseId: String) = http.get("api/v1/downloads/${enc(leaseId)}/tracks", LeaseTracks.serializer())
    override suspend fun subtitle(leaseId: String, streamId: String) = http.get("api/v1/downloads/${enc(leaseId)}/subtitles/${enc(streamId)}", SubtitlePayload.serializer())
    private fun enc(s: String) = java.net.URLEncoder.encode(s, "UTF-8")
    override suspend fun renew(leaseId: String) = http.post("api/v1/downloads/${java.net.URLEncoder.encode(leaseId, "UTF-8")}/renew", "{}", Lease.serializer())
    override suspend fun release(leaseId: String) { http.delete("api/v1/downloads/${java.net.URLEncoder.encode(leaseId, "UTF-8")}", Released.serializer()) }
    override suspend fun leases() = http.get("api/v1/downloads", ListSerializer(Lease.serializer()))
}
