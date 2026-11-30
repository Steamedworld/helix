package app.helix.auth

import app.helix.model.*
import app.helix.network.*
import kotlinx.coroutines.runBlocking
import okhttp3.mockwebserver.*
import kotlin.test.*

private const val CAPS2 = """{"ok":true,"data":{"product":"helix","apiVersion":1,"auth":{"modes":["bearer-device-session"],"refreshRotation":"single-use"},"features":[]}}"""
private val TV = DeviceInfo("Living Room TV", DevicePlatform.AndroidTv.wire)
private const val TICKET = """{"ok":true,"data":{"pairingId":"p1","code":"ABCD-EFGH","pollToken":"hxp_secret","expiresAt":9999999999999,"expiresInSeconds":600,"pollIntervalSeconds":3}}"""
private fun approved() = """{"ok":true,"data":{"state":"approved","deviceSessionId":"d1","accessToken":"hxa_a","accessExpiresAt":9999999999999,"refreshToken":"hxr_r","refreshExpiresAt":9999999999999,"user":{"id":"u1","username":"alice","displayName":"Alice","role":"user"}}}"""

class PairingTest {
    private lateinit var server: MockWebServer
    private val polls = ArrayDeque<String>()
    private val seenBodies = mutableListOf<String>()

    @BeforeTest fun up() {
        server = MockWebServer()
        server.dispatcher = object : Dispatcher() {
            override fun dispatch(request: RecordedRequest): MockResponse = when (request.path) {
                "/api/v1/auth/native/capabilities" -> MockResponse().setBody(CAPS2)
                "/api/v1/auth/pair/start" -> MockResponse().setBody(TICKET)
                "/api/v1/auth/pair/poll" -> { seenBodies += request.body.readUtf8(); MockResponse().setBody(polls.removeFirst()) }
                else -> MockResponse().setResponseCode(404).setBody("""{"ok":false,"error":"nf"}""")
            }
        }
        server.start()
    }
    @AfterTest fun down() { server.shutdown() }

    private fun mgr(store: TokenStore = InMemoryTokenStore()) =
        SessionManager(HomeAddress.parse(server.url("/").toString(), DevelopmentExceptions(setOf("127.0.0.1", "localhost"))), store)

    @Test fun pendingThenApprovedStoresASessionAndNeverShowsSecrets() = runBlocking {
        polls += listOf("""{"ok":true,"data":{"state":"pending"}}""", approved())
        val store = InMemoryTokenStore(); val m = mgr(store)
        val t = m.startPairing(TV)
        assertEquals("ABCD-EFGH", t.code); assertFalse(t.toString().contains("hxp_secret"))
        val sleeps = mutableListOf<Long>()
        val out = m.awaitPairing(t) { sleeps += it }
        assertIs<PairingOutcome.Paired>(out); assertEquals("alice", (out as PairingOutcome.Paired).user.username)
        assertEquals(listOf(3000L), sleeps)
        assertEquals("hxa_a", store.load().sessions.single().accessToken)
        assertIs<AuthState.SignedIn>(m.state.value)
        assertTrue(seenBodies.all { it.contains("hxp_secret") && !it.contains("ABCD") }); Unit
    }

    @Test fun deniedAndExpiredStoreNothing() = runBlocking {
        polls += """{"ok":true,"data":{"state":"denied"}}"""
        val s1 = InMemoryTokenStore(); val m1 = mgr(s1)
        assertEquals(PairingOutcome.Denied, m1.awaitPairing(m1.startPairing(TV)) {}); assertTrue(s1.load().sessions.isEmpty())
        polls += """{"ok":true,"data":{"state":"expired"}}"""
        val m2 = mgr(); assertEquals(PairingOutcome.Expired, m2.awaitPairing(m2.startPairing(TV)) {})
        // a gone pairing (404) also ends the wait
        polls += """{"ok":false,"error":"gone"}"""
        server.dispatcher = object : Dispatcher() { override fun dispatch(request: RecordedRequest) = when (request.path) {
            "/api/v1/auth/native/capabilities" -> MockResponse().setBody(CAPS2); "/api/v1/auth/pair/start" -> MockResponse().setBody(TICKET)
            else -> MockResponse().setResponseCode(404).setBody("""{"ok":false,"error":"Pairing not found"}""") } }
        val m3 = mgr(); assertEquals(PairingOutcome.Expired, m3.awaitPairing(m3.startPairing(TV)) {}); Unit
    }

    @Test fun clientSideExpiryStopsPollingWithoutContactingTheHome() = runBlocking {
        val m = SessionManager(HomeAddress.parse(server.url("/").toString(), DevelopmentExceptions(setOf("127.0.0.1", "localhost"))), InMemoryTokenStore(), clock = { 10_000_000_000_000 })
        val t = PairingTicket("p", "AAAA-BBBB", "hxp_x", expiresAt = 1000)
        assertEquals(PairingOutcome.Expired, m.awaitPairing(t) { fail("must not sleep") })
        assertTrue(seenBodies.isEmpty()); Unit
    }
}
