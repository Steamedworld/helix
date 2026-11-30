package app.helix.offline

import app.helix.model.HelixJson
import app.helix.network.HelixHttp
import kotlinx.serialization.builtins.ListSerializer

/** Lease endpoints of the Home (`/api/v1/downloads`). All are native-device-session only. */
interface LeaseApi {
    suspend fun capabilities(): DownloadCapabilities
    suspend fun authorize(mediaItemId: String, quality: String = "original"): Lease
    suspend fun renew(leaseId: String): Lease
    suspend fun release(leaseId: String)
    suspend fun leases(): List<Lease>
}

class HttpLeaseApi(private val http: HelixHttp) : LeaseApi {
    override suspend fun capabilities() = http.get("api/v1/downloads/capabilities", DownloadCapabilities.serializer())
    override suspend fun authorize(mediaItemId: String, quality: String) =
        http.post("api/v1/downloads/authorize", HelixJson.encodeToString(AuthorizeBody.serializer(), AuthorizeBody(mediaItemId, quality)), Lease.serializer())
    override suspend fun renew(leaseId: String) = http.post("api/v1/downloads/${java.net.URLEncoder.encode(leaseId, "UTF-8")}/renew", "{}", Lease.serializer())
    override suspend fun release(leaseId: String) { http.delete("api/v1/downloads/${java.net.URLEncoder.encode(leaseId, "UTF-8")}", Released.serializer()) }
    override suspend fun leases() = http.get("api/v1/downloads", ListSerializer(Lease.serializer()))
}
