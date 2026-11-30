package app.helix.auth

import app.helix.model.HelixJson
import app.helix.model.HelixUser
import kotlinx.serialization.Serializable
import java.io.File
import java.util.Base64

/** Credentials for one household member on one Home. `toString` never prints token material. */
@Serializable
data class StoredSession(
    val homeUrl: String,
    val deviceSessionId: String,
    val accessToken: String,
    val accessExpiresAt: Long,
    val refreshToken: String,
    val refreshExpiresAt: Long,
    val user: HelixUser,
) {
    override fun toString() = "StoredSession(home=$homeUrl, user=${user.id}, tokens=<redacted>)"
}

@Serializable
data class StoredState(val sessions: List<StoredSession> = emptyList(), val activeUserId: String? = null)

interface TokenStore {
    suspend fun load(): StoredState
    suspend fun save(state: StoredState)
    suspend fun clear()
}

class InMemoryTokenStore : TokenStore {
    private var s = StoredState()
    override suspend fun load() = s
    override suspend fun save(state: StoredState) { s = state }
    override suspend fun clear() { s = StoredState() }
}

/**
 * Persists [StoredState] as one AEAD blob. The Home URL is bound as associated data so a blob cannot be
 * replayed under a different Home. Corrupt, tampered or undecryptable data is treated as "signed out" and
 * deleted, never as an error that leaks content. Passwords are never part of the state.
 */
class EncryptedFileTokenStore(private val file: File, private val cipher: SecretCipher, private val aad: ByteArray = "helix-session-v1".toByteArray()) : TokenStore {
    override suspend fun load(): StoredState {
        if (!file.exists()) return StoredState()
        return try {
            val plain = cipher.decrypt(Base64.getDecoder().decode(file.readText().trim()), aad)
            HelixJson.decodeFromString(StoredState.serializer(), plain.decodeToString())
        } catch (e: Exception) {
            file.delete(); StoredState()
        }
    }

    override suspend fun save(state: StoredState) {
        val blob = cipher.encrypt(HelixJson.encodeToString(StoredState.serializer(), state).toByteArray(), aad)
        val tmp = File(file.parentFile, file.name + ".tmp")
        tmp.writeText(Base64.getEncoder().encodeToString(blob))
        if (!tmp.renameTo(file)) { file.writeText(tmp.readText()); tmp.delete() }
    }

    override suspend fun clear() { file.delete() }
}
