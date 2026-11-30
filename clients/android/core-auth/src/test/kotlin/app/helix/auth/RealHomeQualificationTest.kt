package app.helix.auth

import app.helix.model.*
import app.helix.network.*
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.async
import kotlinx.serialization.Serializable
import okhttp3.OkHttpClient
import org.junit.jupiter.api.Tag
import org.junit.jupiter.api.Test
import kotlin.test.*

@Serializable private data class MeData(val user: HelixUser)
@Serializable private data class ApproveBody(val code: String, val decision: String)

/**
 * Native client ⇄ REAL Helix backend (an isolated qualification Home started by
 * packages/backend/scripts/qualification-home.ts). Fails, never skips, when the Home is not provided.
 * Cleartext to 127.0.0.1 is allowed here only through the explicit DevelopmentExceptions.
 */
@Tag("real-home")
class RealHomeQualificationTest {
    private val url = System.getenv("HELIX_QUALIFY_URL").orEmpty()
    private val admin = System.getenv("HELIX_QUALIFY_ADMIN").orEmpty()
    private val alice = System.getenv("HELIX_QUALIFY_USER").orEmpty()
    private val pw = System.getenv("HELIX_QUALIFY_PASSWORD").orEmpty()
    private val dev = DevelopmentExceptions(setOf("127.0.0.1"))
    private val phone = DeviceInfo("Qualification phone", DevicePlatform.AndroidPhone.wire)
    private val tv = DeviceInfo("Qualification TV", DevicePlatform.AndroidTv.wire)

    private fun mgr(store: TokenStore = InMemoryTokenStore()): SessionManager {
        check(url.isNotEmpty() && admin.isNotEmpty() && alice.isNotEmpty() && pw.isNotEmpty()) { "HELIX_QUALIFY_* not set: real-Home qualification cannot run" }
        return SessionManager(HomeAddress.parse(url, dev), store, client = OkHttpClient())
    }
    private suspend fun SessionManager.me() = http.get("api/v1/auth/me", MeData.serializer()).user

    @Test fun nativeLifecycleAgainstARealHome() = runBlocking {
        val store = InMemoryTokenStore(); val m = mgr(store)
        // sign-in + authenticated request (no cookies involved)
        assertEquals(alice, m.signIn(alice, pw, phone).username); assertEquals(alice, m.me().username)
        // wrong password is a generic failure
        assertFailsWith<ApiException.Unauthorized> { mgr().signIn(alice, "wrong-password-1", phone) }
        // refresh rotation: force a refresh with the current (still valid) access token rejected
        val before = store.load().sessions.single()
        assertNotNull(m.refreshAfterUnauthorized(before.accessToken))
        val after = store.load().sessions.single()
        assertNotEquals(before.accessToken, after.accessToken); assertNotEquals(before.refreshToken, after.refreshToken)
        assertEquals(alice, m.me().username)
        // refresh replay: presenting the rotated-away refresh token must fail AND kill the session
        val replay = HelixHttp(HomeAddress.parse(url, dev))
        assertFailsWith<ApiException.SessionEnded> { replay.post("api/v1/auth/native/refresh", HelixJson.encodeToString(RefreshRequest.serializer(), RefreshRequest(before.refreshToken)), IssuedSession.serializer(), authenticated = false) }
        assertFailsWith<ApiException.SessionEnded> { m.me() }
        assertIs<AuthState.SessionEnded>(m.state.value); assertTrue(store.load().sessions.isEmpty())
    }

    @Test fun logoutDeviceListAndAdminRevocation() = runBlocking {
        val a1 = mgr(); val a2 = mgr(); val adm = mgr()
        a1.signIn(alice, pw, phone); a2.signIn(alice, pw, tv); adm.signIn(admin, pw, phone)
        // member sees only own devices, current flagged, no token material
        val mine = a1.listDevices()
        assertTrue(mine.all { it.userId == a1.me().id }); assertEquals(1, mine.count { it.current })
        assertTrue(mine.any { it.deviceName == "Qualification TV" })
        // household isolation: another member cannot list all or revoke someone else's device
        val bob = mgr(); bob.signIn("qbob", pw, phone)
        assertFailsWith<ApiException.Forbidden> { bob.listDevices(all = true) }
        val tvId = mine.first { it.deviceName == "Qualification TV" }.id
        assertFailsWith<ApiException.NotFound> { bob.revokeDevice(tvId) }
        // admin revokes the TV: it loses access on its next request (refresh also fails → session ended)
        assertTrue(adm.listDevices(all = true).any { it.id == tvId })
        assertTrue(adm.revokeDevice(tvId).revoked)
        assertFailsWith<ApiException.SessionEnded> { a2.me() }
        assertEquals(alice, a1.me().username) // phone unaffected
        // logout of the phone
        a1.logout(); assertEquals(AuthState.SignedOut, a1.state.value)
    }

    @Serializable private data class Decision(val decision: String)

    @Test fun tvPairingAgainstARealHome() = runBlocking {
        val tvStore = InMemoryTokenStore(); val tvMgr = mgr(tvStore); val phoneMgr = mgr()
        phoneMgr.signIn(alice, pw, phone)
        val ticket = tvMgr.startPairing(tv)
        // nothing is granted until a member approves
        val poll = this.async { tvMgr.awaitPairing(ticket) { kotlinx.coroutines.delay(300) } }
        kotlinx.coroutines.delay(800); assertTrue(tvStore.load().sessions.isEmpty())
        val approve = HelixJson.encodeToString(ApproveBody.serializer(), ApproveBody(ticket.code, "approve"))
        assertEquals("approve", phoneMgr.http.post("api/v1/auth/pair/approve", approve, Decision.serializer()).decision)
        val out = poll.await()
        assertIs<PairingOutcome.Paired>(out); assertEquals(alice, (out as PairingOutcome.Paired).user.username)
        // the TV now has its own, individually revocable session scoped to alice
        assertEquals(alice, tvMgr.me().username)
        val tvId = tvStore.load().sessions.single().deviceSessionId
        assertTrue(phoneMgr.revokeDevice(tvId).revoked)
        assertFailsWith<ApiException.SessionEnded> { tvMgr.me() }
        // the code is single use
        assertFailsWith<ApiException.NotFound> { phoneMgr.http.post("api/v1/auth/pair/approve", approve, Decision.serializer()) }
        // an unapproved pairing cannot be collected with the code alone
        val t2 = tvMgr.startPairing(tv)
        val wrong = HelixHttp(HomeAddress.parse(url, dev))
        assertFailsWith<ApiException.NotFound> { wrong.post("api/v1/auth/pair/poll", HelixJson.encodeToString(PairPollRequest.serializer(), PairPollRequest(t2.pairingId, t2.code)), PairPollResponse.serializer(), authenticated = false) }
        Unit
    }

    @Test fun sessionRestoresFromEncryptedStorage() = runBlocking {
        val f = java.io.File.createTempFile("helix", ".bin"); f.delete()
        val key = javax.crypto.KeyGenerator.getInstance("AES").apply { init(256) }.generateKey()
        mgr(EncryptedFileTokenStore(f, AesGcmCipher(key))).signIn(alice, pw, phone)
        val restored = mgr(EncryptedFileTokenStore(f, AesGcmCipher(key)))
        assertIs<AuthState.SignedIn>(restored.restore()); assertEquals(alice, restored.me().username)
        assertFalse(f.readText().contains("hxa_")); f.delete(); Unit
    }
}
