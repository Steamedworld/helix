package app.helix.auth

import app.helix.model.*
import app.helix.network.*
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import okhttp3.HttpUrl
import okhttp3.OkHttpClient

sealed interface AuthState {
    data object SignedOut : AuthState
    data class SignedIn(val user: HelixUser, val homeUrl: String) : AuthState
    /** The Home ended the session (revoked, replayed, expired). Credentials are already erased. */
    data class SessionEnded(val user: HelixUser?) : AuthState
}

/**
 * Owns the device session lifecycle for one Home:
 *  - sign in with username+password (the password is used once and never stored),
 *  - single-flight refresh with rotation (concurrent callers share one refresh; a lost rotation means the
 *    Home treats the next attempt as replay and ends the session; the manager then signs the user out cleanly),
 *  - logout (best effort server revoke, always erases local credentials),
 *  - household member switching (one device session per member, switched locally).
 */
class SessionManager(
    val baseUrl: HttpUrl,
    private val store: TokenStore,
    private val clock: () -> Long = System::currentTimeMillis,
    client: OkHttpClient? = null,
    private val refreshSkewMs: Long = 60_000,
) : BearerProvider {
    private val lock = Mutex()
    private val _state = MutableStateFlow<AuthState>(AuthState.SignedOut)
    val state: StateFlow<AuthState> = _state

    /** Credentials-free HTTP used for unauthenticated calls and the refresh itself. */
    private val plain = HelixHttp(baseUrl, null, client = client)
    /** Authenticated HTTP for the app. */
    val http = HelixHttp(baseUrl, this, client = client)

    private var cache: StoredState? = null
    private suspend fun st(): StoredState = cache ?: store.load().also { cache = it }
    private suspend fun put(s: StoredState) { cache = s; store.save(s) }
    private fun StoredState.active() = sessions.firstOrNull { it.user.id == activeUserId && it.homeUrl == baseUrl.toString() }

    /** Restores the persisted session on app start. Does not touch the network. */
    suspend fun restore(): AuthState = lock.withLock {
        val a = st().active()
        val next = if (a != null) AuthState.SignedIn(a.user, a.homeUrl) else AuthState.SignedOut
        _state.value = next; next
    }

    suspend fun capabilities(): NativeCapabilities {
        val caps = plain.get("api/v1/auth/native/capabilities", NativeCapabilities.serializer(), authenticated = false)
        if (caps.product != "helix") throw ApiException.Protocol("This address is not a Helix Home.")
        if (caps.apiVersion < HelixHttp.MIN_API_VERSION) throw ApiException.Incompatible(caps.apiVersion, HelixHttp.MIN_API_VERSION)
        return caps
    }

    suspend fun signIn(username: String, password: String, device: DeviceInfo): HelixUser {
        capabilities()
        val body = HelixJson.encodeToString(NativeLoginRequest.serializer(), NativeLoginRequest(username, password, device))
        val issued = plain.post("api/v1/auth/native/login", body, IssuedSession.serializer(), authenticated = false)
        return lock.withLock {
            val s = st()
            val mine = issued.toStored()
            // Replace any older session for the same member on this Home.
            put(StoredState(s.sessions.filterNot { it.user.id == mine.user.id && it.homeUrl == mine.homeUrl } + mine, mine.user.id))
            _state.value = AuthState.SignedIn(mine.user, mine.homeUrl)
            mine.user
        }
    }

    /** TV pairing step 1: ask the Home for a short-lived code to display. No credentials are involved. */
    suspend fun startPairing(device: DeviceInfo): PairingTicket {
        capabilities()
        val body = HelixJson.encodeToString(PairStartRequest.serializer(), PairStartRequest(device))
        return plain.post("api/v1/auth/pair/start", body, PairingTicket.serializer(), authenticated = false)
    }

    /**
     * TV pairing step 2: wait for a household member to approve the code on another device. On approval the
     * issued device session is stored exactly like a password sign-in. Cancelling the coroutine stops polling.
     */
    suspend fun awaitPairing(ticket: PairingTicket, sleep: suspend (Long) -> Unit = { kotlinx.coroutines.delay(it) }): PairingOutcome {
        val interval = (ticket.pollIntervalSeconds.coerceIn(2, 30)) * 1000L
        while (true) {
            if (clock() >= ticket.expiresAt + 5_000) return PairingOutcome.Expired
            val body = HelixJson.encodeToString(PairPollRequest.serializer(), PairPollRequest(ticket.pairingId, ticket.pollToken))
            val r = try { plain.post("api/v1/auth/pair/poll", body, PairPollResponse.serializer(), authenticated = false) }
            catch (e: ApiException.RateLimited) { sleep(maxOf(interval, (e.retryAfterSeconds ?: 0) * 1000)); continue }
            catch (e: ApiException.NotFound) { return PairingOutcome.Expired }
            when (r.state) {
                "pending" -> sleep(interval)
                "denied" -> return PairingOutcome.Denied
                "expired" -> return PairingOutcome.Expired
                "approved" -> {
                    val issued = IssuedSession(r.deviceSessionId!!, r.accessToken!!, r.accessExpiresAt!!, r.refreshToken!!, r.refreshExpiresAt!!, r.user!!)
                    return lock.withLock {
                        val s = st(); val mine = issued.toStored()
                        put(StoredState(s.sessions.filterNot { it.user.id == mine.user.id && it.homeUrl == mine.homeUrl } + mine, mine.user.id))
                        _state.value = AuthState.SignedIn(mine.user, mine.homeUrl)
                        PairingOutcome.Paired(mine.user)
                    }
                }
                else -> return PairingOutcome.Expired
            }
        }
    }

    override suspend fun accessToken(): String? = lock.withLock {
        val a = st().active() ?: return null
        if (a.accessExpiresAt - refreshSkewMs > clock()) return a.accessToken
        refreshLocked(a)
    }

    override suspend fun refreshAfterUnauthorized(rejected: String): String? = lock.withLock {
        val a = st().active() ?: return null
        // Another caller already rotated while we waited for the lock: use the fresh token, don't rotate again.
        if (a.accessToken != rejected && a.accessExpiresAt > clock()) return a.accessToken
        refreshLocked(a)
    }

    private suspend fun refreshLocked(a: StoredSession): String? {
        return try {
            val r = plain.post("api/v1/auth/native/refresh", HelixJson.encodeToString(RefreshRequest.serializer(), RefreshRequest(a.refreshToken)), IssuedSession.serializer(), authenticated = false)
            val fresh = r.toStored()
            val s = st()
            put(s.copy(sessions = s.sessions.map { if (it.user.id == a.user.id && it.homeUrl == a.homeUrl) fresh else it }))
            fresh.accessToken
        } catch (e: ApiException.SessionEnded) {
            endSession(a); null
        } catch (e: ApiException.Unauthorized) {
            endSession(a); null
        }
        // Offline / timeout / 5xx propagate: the session is intact and the caller can retry later.
    }

    private suspend fun endSession(a: StoredSession) {
        val s = st()
        val rest = s.sessions.filterNot { it.user.id == a.user.id && it.homeUrl == a.homeUrl }
        put(StoredState(rest, rest.firstOrNull { it.homeUrl == a.homeUrl }?.user?.id))
        _state.value = AuthState.SessionEnded(a.user)
    }

    /** Signs out the active member. The server revoke is best effort; local credentials are always erased. */
    suspend fun logout() {
        val a = lock.withLock { st().active() } ?: return
        runCatching { http.post("api/v1/auth/native/logout", null, RevokeAck.serializer()) }
        lock.withLock {
            val s = st()
            val rest = s.sessions.filterNot { it.user.id == a.user.id && it.homeUrl == a.homeUrl }
            put(StoredState(rest, null))
            _state.value = AuthState.SignedOut
        }
    }

    /** Household members that already have a session on this Home (for the member picker). */
    suspend fun members(): List<HelixUser> = lock.withLock { st().sessions.filter { it.homeUrl == baseUrl.toString() }.map { it.user } }

    /** Switches to a member who is already signed in on this device. No password is needed or stored. */
    suspend fun switchTo(userId: String): Boolean = lock.withLock {
        val s = st(); val target = s.sessions.firstOrNull { it.user.id == userId && it.homeUrl == baseUrl.toString() } ?: return false
        put(s.copy(activeUserId = userId)); _state.value = AuthState.SignedIn(target.user, target.homeUrl); true
    }

    suspend fun listDevices(all: Boolean = false): List<DeviceSessionView> =
        http.get("api/v1/auth/devices", DeviceSessionList.serializer(), if (all) mapOf("scope" to "all") else emptyMap()).sessions

    suspend fun revokeDevice(id: String): RevokeResult = http.delete("api/v1/auth/devices/$id", RevokeResult.serializer())

    private fun IssuedSession.toStored() = StoredSession(baseUrl.toString(), deviceSessionId, accessToken, accessExpiresAt, refreshToken, refreshExpiresAt, user)
}

@kotlinx.serialization.Serializable
internal data class RevokeAck(val ok: Boolean = true)
