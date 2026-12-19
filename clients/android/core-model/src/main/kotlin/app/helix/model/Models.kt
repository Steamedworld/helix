package app.helix.model

import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json

/** The one JSON configuration every client module uses. Unknown fields are ignored so older clients keep working. */
val HelixJson: Json = Json { ignoreUnknownKeys = true; explicitNulls = false; encodeDefaults = true }

/** Server envelope: `{ok:true,data}` or `{ok:false,error,code?}`. */
@Serializable
data class ErrorEnvelope(val ok: Boolean = false, val error: String? = null, val code: String? = null)

@Serializable
data class HelixUser(
    val id: String,
    val username: String? = null,
    val displayName: String,
    val role: String = "user",
)

@Serializable
data class DeviceInfo(val name: String, val platform: String)

enum class DevicePlatform(val wire: String) {
    AndroidPhone("android_phone"), AndroidTablet("android_tablet"), AndroidTv("android_tv"), Desktop("desktop"), Other("other"),
}

@Serializable
data class NativeLoginRequest(val username: String, val password: String, val device: DeviceInfo) {
    override fun toString() = "NativeLoginRequest(username=$username, password=<redacted>)"
}

@Serializable
data class RefreshRequest(val refreshToken: String) {
    override fun toString() = "RefreshRequest(refreshToken=<redacted>)"
}

/** Issued credentials. `toString` never prints token material. */
@Serializable
data class IssuedSession(
    val deviceSessionId: String,
    val accessToken: String,
    val accessExpiresAt: Long,
    val refreshToken: String,
    val refreshExpiresAt: Long,
    val user: HelixUser,
) {
    override fun toString() = "IssuedSession(deviceSessionId=$deviceSessionId, user=${user.id}, tokens=<redacted>)"
}

@Serializable
data class AuthCapabilities(
    val modes: List<String> = emptyList(),
    val accessTokenTtlSeconds: Long = 0,
    val refreshTokenTtlSeconds: Long = 0,
    val refreshRotation: String = "",
    val platforms: List<String> = emptyList(),
)

@Serializable
data class NativeCapabilities(
    val product: String = "",
    val apiVersion: Int = 0,
    val auth: AuthCapabilities = AuthCapabilities(),
    val features: List<String> = emptyList(),
)

@Serializable
data class DeviceSessionView(
    val id: String,
    val userId: String,
    val deviceName: String,
    val platform: String,
    val createdAt: Long,
    val lastSeenAt: Long,
    val expiresAt: Long,
    val current: Boolean,
    val userDisplayName: String? = null,
)

@Serializable
data class DeviceSessionList(val sessions: List<DeviceSessionView>)

@Serializable
data class RevokeResult(val revoked: Boolean, @SerialName("current") val current: Boolean = false)

@Serializable
data class PairStartRequest(val device: DeviceInfo)

/** What the TV displays (code) and keeps private (pollToken). `toString` hides the secret. */
@Serializable
data class PairingTicket(
    val pairingId: String, val code: String, val pollToken: String,
    val expiresAt: Long, val expiresInSeconds: Int = 600, val pollIntervalSeconds: Int = 3,
) { override fun toString() = "PairingTicket(id=$pairingId, code=$code, pollToken=<redacted>)" }

@Serializable
data class PairPollRequest(val pairingId: String, val pollToken: String)

@Serializable
data class PairPollResponse(
    val state: String,
    val deviceSessionId: String? = null, val accessToken: String? = null, val accessExpiresAt: Long? = null,
    val refreshToken: String? = null, val refreshExpiresAt: Long? = null, val user: HelixUser? = null,
)

sealed interface PairingOutcome {
    data class Paired(val user: HelixUser) : PairingOutcome
    data object Denied : PairingOutcome
    data object Expired : PairingOutcome
}
