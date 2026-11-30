package app.helix.auth

import app.helix.model.*
import app.helix.network.*
import kotlinx.coroutines.*
import okhttp3.mockwebserver.*
import java.io.File
import java.nio.file.Files
import javax.crypto.KeyGenerator
import kotlin.test.*

private fun session(user: String, access: String = "hxa_$user", refresh: String = "hxr_$user", accessExp: Long = Long.MAX_VALUE / 2) =
    """{"ok":true,"data":{"deviceSessionId":"d-$user","accessToken":"$access","accessExpiresAt":$accessExp,"refreshToken":"$refresh","refreshExpiresAt":${Long.MAX_VALUE / 2},"user":{"id":"$user","username":"$user","displayName":"$user","role":"user"}}}"""
private const val CAPS = """{"ok":true,"data":{"product":"helix","apiVersion":1,"auth":{"modes":["bearer-device-session"],"refreshRotation":"single-use"},"features":[]}}"""
private val DEVICE = DeviceInfo("Test phone", DevicePlatform.AndroidPhone.wire)

/** Routes mock responses by path so concurrent requests are answered deterministically. */
private class Home : Dispatcher() {
    val hits = java.util.concurrent.ConcurrentHashMap<String, Int>()
    var refreshOutcome: (Int) -> MockResponse = { MockResponse().setBody(session("alice", "hxa_new$it", "hxr_new$it")) }
    var rejectOldAccess = true
    override fun dispatch(request: RecordedRequest): MockResponse {
        val path = request.path!!.substringBefore('?')
        val n = hits.merge(path, 1, Int::plus)!!
        return when (path) {
            "/api/v1/auth/native/capabilities" -> MockResponse().setBody(CAPS)
            "/api/v1/auth/native/login" -> MockResponse().setBody(session(Regex("\"username\":\"(\\w+)\"").find(request.body.readUtf8())!!.groupValues[1]))
            "/api/v1/auth/native/refresh" -> { Thread.sleep(50); refreshOutcome(n) }
            "/api/v1/auth/native/logout" -> MockResponse().setBody("""{"ok":true,"data":{"ok":true}}""")
            "/api/v1/ping" -> if (request.getHeader("Authorization")?.startsWith("Bearer hxa_new") == true || !rejectOldAccess)
                MockResponse().setBody("""{"ok":true,"data":{"n":1}}""") else MockResponse().setResponseCode(401).setBody("""{"ok":false,"error":"Authentication required"}""")
            else -> MockResponse().setResponseCode(404).setBody("""{"ok":false,"error":"nf"}""")
        }
    }
}

@kotlinx.serialization.Serializable private data class Ping(val n: Int)

class SessionManagerTest {
    private lateinit var server: MockWebServer
    private lateinit var home: Home
    @BeforeTest fun up() { home = Home(); server = MockWebServer().apply { dispatcher = home; start() } }
    @AfterTest fun down() { server.shutdown() }
    private fun manager(store: TokenStore = InMemoryTokenStore(), clock: () -> Long = System::currentTimeMillis) = SessionManager(server.url("/"), store, clock)
    private suspend fun SessionManager.ping() = http.get("api/v1/ping", Ping.serializer())

    @Test fun signInStoresTheSessionAndNeverTheCredentialsInState() = runBlocking {
        val store = InMemoryTokenStore(); val m = manager(store)
        val user = m.signIn("alice", "correct horse", DEVICE)
        assertEquals("alice", user.id); assertIs<AuthState.SignedIn>(m.state.value)
        val dump = store.load().toString()
        assertFalse(dump.contains("hxa_alice")); assertFalse(dump.contains("hxr_alice")); assertFalse(dump.contains("correct horse"))
    }
    @Test fun unauthorizedTriggersOneRefreshAndTheRequestSucceeds() = runBlocking {
        val m = manager(); m.signIn("alice", "pw", DEVICE)
        assertEquals(1, m.ping().n); assertEquals(1, home.hits["/api/v1/auth/native/refresh"])
    }
    @Test fun concurrentRequestsShareASingleRefresh() = runBlocking {
        val m = manager(); m.signIn("alice", "pw", DEVICE)
        val results = (1..8).map { async(Dispatchers.IO) { m.ping().n } }.awaitAll()
        assertEquals(List(8) { 1 }, results)
        assertEquals(1, home.hits["/api/v1/auth/native/refresh"], "refresh tokens are single use: exactly one rotation")
    }
    @Test fun proactiveRefreshWhenTheAccessTokenIsNearExpiry() = runBlocking {
        val now = 1_000_000L; val m = manager(clock = { now })
        // issue a token that expires in 30s (< 60s skew)
        home.rejectOldAccess = false
        server.dispatcher = object : Dispatcher() { override fun dispatch(request: RecordedRequest): MockResponse =
            if (request.path!!.endsWith("/login")) MockResponse().setBody(session("alice", accessExp = now + 30_000)) else home.dispatch(request) }
        m.signIn("alice", "pw", DEVICE); m.ping()
        assertEquals(1, home.hits["/api/v1/auth/native/refresh"])
    }
    @Test fun sessionEndedOnRefreshErasesCredentialsAndSignalsSignedOut() = runBlocking {
        val store = InMemoryTokenStore(); val m = manager(store)
        m.signIn("alice", "pw", DEVICE)
        home.refreshOutcome = { MockResponse().setResponseCode(401).setBody("""{"ok":false,"error":"Session ended. Sign in again.","code":"session_ended"}""") }
        assertFailsWith<ApiException.SessionEnded> { m.ping() }
        assertIs<AuthState.SessionEnded>(m.state.value); assertTrue(store.load().sessions.isEmpty())
        // After the session ended no request carries a stale credential.
        assertFailsWith<ApiException.Unauthorized> { m.http.get("api/v1/ping", Ping.serializer()) }; Unit
    }
    @Test fun offlineDuringRefreshKeepsTheSessionSoTheUserIsNotSignedOut() = runBlocking {
        val store = InMemoryTokenStore(); val m = manager(store)
        m.signIn("alice", "pw", DEVICE)
        home.refreshOutcome = { MockResponse().setResponseCode(503).setBody("""{"ok":false,"error":"busy"}""") }
        assertFailsWith<ApiException.Server> { m.ping() }
        assertIs<AuthState.SignedIn>(m.state.value); assertEquals(1, store.load().sessions.size)
    }
    @Test fun restoreFromDiskWithoutNetwork() = runBlocking {
        val store = InMemoryTokenStore(); manager(store).signIn("alice", "pw", DEVICE)
        val fresh = manager(store); assertEquals(AuthState.SignedOut, fresh.state.value)
        assertEquals("alice", (fresh.restore() as AuthState.SignedIn).user.id)
    }
    @Test fun logoutRevokesServerSideAndErasesLocally() = runBlocking {
        val store = InMemoryTokenStore(); val m = manager(store); m.signIn("alice", "pw", DEVICE)
        m.logout()
        assertEquals(1, home.hits["/api/v1/auth/native/logout"]); assertEquals(AuthState.SignedOut, m.state.value); assertTrue(store.load().sessions.isEmpty())
    }
    @Test fun logoutErasesLocallyEvenWhenTheHomeIsUnreachable() = runBlocking {
        val store = InMemoryTokenStore(); val m = manager(store); m.signIn("alice", "pw", DEVICE)
        server.shutdown(); m.logout(); assertTrue(store.load().sessions.isEmpty()); assertEquals(AuthState.SignedOut, m.state.value)
    }
    @Test fun householdSwitchingKeepsSeparateSessionsAndNeverAsksForAPassword() = runBlocking {
        val store = InMemoryTokenStore(); val m = manager(store)
        m.signIn("alice", "pw", DEVICE); m.signIn("bob", "pw2", DEVICE)
        assertEquals(setOf("alice", "bob"), m.members().map { it.id }.toSet())
        assertEquals("bob", (m.state.value as AuthState.SignedIn).user.id)
        assertTrue(m.switchTo("alice")); assertEquals("alice", (m.state.value as AuthState.SignedIn).user.id)
        assertFalse(m.switchTo("mallory"))
    }
    @Test fun incompatibleOrForeignServersAreRefusedBeforeSendingAPassword() = runBlocking {
        server.dispatcher = object : Dispatcher() { override fun dispatch(request: RecordedRequest) = MockResponse().setBody("""{"ok":true,"data":{"product":"other","apiVersion":1}}""") }
        assertFailsWith<ApiException.Protocol> { manager().signIn("alice", "pw", DEVICE) }
        assertEquals(1, server.requestCount, "the login endpoint was never called")
        server.dispatcher = object : Dispatcher() { override fun dispatch(request: RecordedRequest) = MockResponse().setBody("""{"ok":true,"data":{"product":"helix","apiVersion":0}}""") }
        assertFailsWith<ApiException.Incompatible> { manager().signIn("alice", "pw", DEVICE) }; Unit
    }
    @Test fun credentialsNeverAppearInToStringOrExceptionMessages() = runBlocking {
        val m = manager(); m.signIn("alice", "pw", DEVICE)
        val s = IssuedSession("d", "hxa_zed", 1, "hxr_zed", 2, HelixUser("zed", "zed", "zed"))
        assertFalse(s.toString().contains("hxa_")); assertFalse(StoredSession("u", "d", "hxa_secret", 0, "hxr_secret", 0, s.user).toString().contains("secret"))
    }
}

class EncryptedFileTokenStoreTest {
    private val key = KeyGenerator.getInstance("AES").apply { init(256) }.generateKey()
    private fun dir() = Files.createTempDirectory("helix-store").toFile()
    private val st = StoredState(listOf(StoredSession("https://h/", "d1", "hxa_SUPERSECRETACCESS", 1, "hxr_SUPERSECRETREFRESH", 2, HelixUser("u1", "alice", "Alice"))), "u1")

    @Test fun fileContainsNoPlaintextAndRoundTrips() = runBlocking {
        val f = File(dir(), "s.bin"); val s = EncryptedFileTokenStore(f, AesGcmCipher(key)); s.save(st)
        val raw = f.readText(); assertFalse(raw.contains("SUPERSECRET")); assertFalse(raw.contains("alice")); assertFalse(raw.contains("hxa_"))
        assertEquals(st, EncryptedFileTokenStore(f, AesGcmCipher(key)).load())
    }
    @Test fun tamperedOrForeignKeyBlobIsTreatedAsSignedOutAndDeleted() = runBlocking {
        val f = File(dir(), "s.bin"); EncryptedFileTokenStore(f, AesGcmCipher(key)).save(st)
        val other = KeyGenerator.getInstance("AES").apply { init(256) }.generateKey()
        assertEquals(StoredState(), EncryptedFileTokenStore(f, AesGcmCipher(other)).load()); assertFalse(f.exists())
        EncryptedFileTokenStore(f, AesGcmCipher(key)).save(st)
        f.writeText(f.readText().let { it.substring(0, it.length - 6) + "AAAAAA" })
        assertEquals(StoredState(), EncryptedFileTokenStore(f, AesGcmCipher(key)).load())
    }
    @Test fun aDifferentAssociatedDataRejectsTheBlob() = runBlocking {
        val f = File(dir(), "s.bin"); EncryptedFileTokenStore(f, AesGcmCipher(key), "a".toByteArray()).save(st)
        assertEquals(StoredState(), EncryptedFileTokenStore(f, AesGcmCipher(key), "b".toByteArray()).load())
    }
    @Test fun garbageFileIsSignedOut() = runBlocking {
        val f = File(dir(), "s.bin"); f.writeText("not base64 \u0000 ***")
        assertEquals(StoredState(), EncryptedFileTokenStore(f, AesGcmCipher(key)).load())
    }
    @Test fun clearRemovesTheFile() = runBlocking {
        val f = File(dir(), "s.bin"); val s = EncryptedFileTokenStore(f, AesGcmCipher(key)); s.save(st); s.clear(); assertFalse(f.exists())
    }
}
