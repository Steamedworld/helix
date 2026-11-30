package app.helix.network

import app.helix.model.*
import kotlinx.coroutines.*
import kotlinx.serialization.Serializable
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import kotlin.test.*

@Serializable data class Ping(val n: Int)

class HomeAddressTest {
    private val dev = DevelopmentExceptions(setOf("127.0.0.1"))
    @Test fun bareHostBecomesHttps() = assertEquals("https://home.example.com/", HomeAddress.parse(" home.example.com ").toString())
    @Test fun keepsPortAndPathPrefix() = assertEquals("https://h.example:8443/helix/", HomeAddress.parse("https://h.example:8443/helix").toString())
    @Test fun cleartextIsRejectedByDefault() { assertFailsWith<ApiException.InsecureAddress> { HomeAddress.parse("http://home.example.com") } }
    @Test fun cleartextIsRejectedEvenForLoopbackInProduction() { assertFailsWith<ApiException.InsecureAddress> { HomeAddress.parse("http://127.0.0.1:3001") } }
    @Test fun cleartextOnlyForExplicitlyListedHost() {
        assertEquals("http://127.0.0.1:3001/", HomeAddress.parse("http://127.0.0.1:3001", dev).toString())
        assertFailsWith<ApiException.InsecureAddress> { HomeAddress.parse("http://192.168.1.5", dev) }
        assertFailsWith<ApiException.InsecureAddress> { HomeAddress.parse("http://127.0.0.1.evil.example", dev) }
    }
    @Test fun rejectsEmbeddedCredentialsQueriesAndGarbage() {
        for (bad in listOf("https://user:pw@home.example.com", "https://home.example.com/?token=abc", "https://home.example.com/#x", "", "   ", "ht!tp://x", "https://" + "a".repeat(300)))
            assertFailsWith<ApiException.InsecureAddress>(bad) { HomeAddress.parse(bad) }
    }
}

class HelixHttpTest {
    private lateinit var server: MockWebServer
    @BeforeTest fun up() { server = MockWebServer().apply { start() } }
    @AfterTest fun down() { server.shutdown() }
    private fun ok(n: Int) = MockResponse().setBody("""{"ok":true,"data":{"n":$n}}""")
    private fun http(bearer: BearerProvider? = null, retry: RetryPolicy = RetryPolicy(baseDelayMs = 1, maxDelayMs = 5)) = HelixHttp(server.url("/"), bearer, retry)

    @Test fun decodesEnvelopeAndSendsBearerOnlyFromProvider() = runBlocking {
        server.enqueue(ok(7))
        val h = http(object : BearerProvider { override suspend fun accessToken() = "hxa_abc"; override suspend fun refreshAfterUnauthorized(rejected: String) = null })
        assertEquals(7, h.get("api/v1/x", Ping.serializer()).n)
        assertEquals("Bearer hxa_abc", server.takeRequest().getHeader("Authorization"))
    }
    @Test fun unauthenticatedCallsCarryNoAuthorization() = runBlocking {
        server.enqueue(ok(1))
        http(object : BearerProvider { override suspend fun accessToken() = "hxa_abc"; override suspend fun refreshAfterUnauthorized(rejected: String) = null })
            .get("api/v1/x", Ping.serializer(), authenticated = false)
        assertNull(server.takeRequest().getHeader("Authorization"))
    }
    @Test fun a401TriggersExactlyOneRefreshAndRetry() = runBlocking {
        server.enqueue(MockResponse().setResponseCode(401).setBody("""{"ok":false,"error":"Authentication required"}""")); server.enqueue(ok(2))
        var refreshes = 0
        val h = http(object : BearerProvider { override suspend fun accessToken() = "old"; override suspend fun refreshAfterUnauthorized(rejected: String): String { refreshes++; assertEquals("old", rejected); return "new" } })
        assertEquals(2, h.get("api/v1/x", Ping.serializer()).n)
        assertEquals(1, refreshes); server.takeRequest(); assertEquals("Bearer new", server.takeRequest().getHeader("Authorization"))
    }
    @Test fun aSecond401AfterRefreshEndsTheSession() = runBlocking {
        repeat(2) { server.enqueue(MockResponse().setResponseCode(401).setBody("""{"ok":false,"error":"x"}""")) }
        val h = http(object : BearerProvider { override suspend fun accessToken() = "a"; override suspend fun refreshAfterUnauthorized(rejected: String) = "b" })
        assertFailsWith<ApiException.SessionEnded> { h.get("api/v1/x", Ping.serializer()) }; Unit
    }
    @Test fun refreshReturningNullEndsTheSession() = runBlocking {
        server.enqueue(MockResponse().setResponseCode(401).setBody("""{"ok":false,"error":"x"}"""))
        val h = http(object : BearerProvider { override suspend fun accessToken() = "a"; override suspend fun refreshAfterUnauthorized(rejected: String) = null })
        assertFailsWith<ApiException.SessionEnded> { h.get("api/v1/x", Ping.serializer()) }; Unit
    }
    @Test fun getRetriesBoundedTimesOn503ThenFails() = runBlocking {
        repeat(5) { server.enqueue(MockResponse().setResponseCode(503).setBody("""{"ok":false,"error":"busy"}""")) }
        assertFailsWith<ApiException.Server> { http().get("api/v1/x", Ping.serializer(), authenticated = false) }
        assertEquals(3, server.requestCount)
    }
    @Test fun getRecoversWhenALaterAttemptSucceeds() = runBlocking {
        server.enqueue(MockResponse().setResponseCode(503).setBody("""{"ok":false,"error":"busy"}""")); server.enqueue(ok(9))
        assertEquals(9, http().get("api/v1/x", Ping.serializer(), authenticated = false).n)
    }
    @Test fun postIsNeverRetried() = runBlocking {
        repeat(3) { server.enqueue(MockResponse().setResponseCode(503).setBody("""{"ok":false,"error":"busy"}""")) }
        assertFailsWith<ApiException.Server> { http().post("api/v1/x", "{}", Ping.serializer(), authenticated = false) }
        assertEquals(1, server.requestCount)
    }
    @Test fun redirectsAreNotFollowedSoCredentialsCannotLeakOrDowngrade() = runBlocking {
        val other = MockWebServer().apply { start() }
        try {
            server.enqueue(MockResponse().setResponseCode(302).setHeader("Location", other.url("/steal").toString()))
            assertFailsWith<ApiException> { http(object : BearerProvider { override suspend fun accessToken() = "hxa_secret"; override suspend fun refreshAfterUnauthorized(rejected: String) = null }).get("api/v1/x", Ping.serializer()) }
            assertEquals(0, other.requestCount)
        } finally { other.shutdown() }
    }
    @Test fun mapsStatusesToStructuredErrors() = runBlocking {
        fun resp(code: Int, err: String, extra: String = "") = MockResponse().setResponseCode(code).setBody("""{"ok":false,"error":"$err"$extra}""")
        server.enqueue(resp(403, "Admin access required")); server.enqueue(resp(404, "nope")); server.enqueue(resp(400, "bad"))
        server.enqueue(resp(429, "slow down").setHeader("Retry-After", "300"))
        server.enqueue(resp(401, "Session ended. Sign in again.", ""","code":"session_ended""""))
        val h = http()
        assertFailsWith<ApiException.Forbidden> { h.get("a", Ping.serializer(), authenticated = false) }
        assertFailsWith<ApiException.NotFound> { h.get("a", Ping.serializer(), authenticated = false) }
        assertFailsWith<ApiException.Client> { h.get("a", Ping.serializer(), authenticated = false) }
        assertEquals(300L, assertFailsWith<ApiException.RateLimited> { h.get("a", Ping.serializer(), authenticated = false) }.retryAfterSeconds)
        assertFailsWith<ApiException.SessionEnded> { h.post("a", null, Ping.serializer(), authenticated = false) }; Unit
    }
    @Test fun malformedBodiesBecomeProtocolErrorsWithoutLeakingContent() = runBlocking {
        server.enqueue(MockResponse().setBody("<html>proxy error SECRETISH</html>"))
        val e = assertFailsWith<ApiException.Protocol> { http().get("a", Ping.serializer(), authenticated = false) }
        assertFalse(e.message!!.contains("SECRETISH"))
    }
    @Test fun unreachableHomeIsOfflineAndGetsRetriedBoundedTimes() = runBlocking {
        val dead = MockWebServer().apply { start() }; val url = dead.url("/"); dead.shutdown()
        assertFailsWith<ApiException.Offline> { HelixHttp(url, null, RetryPolicy(baseDelayMs = 1, maxDelayMs = 2)).get("a", Ping.serializer(), authenticated = false) }; Unit
    }
    @Test fun cancellationCancelsTheInFlightCall() = runBlocking {
        server.enqueue(ok(1).setBodyDelay(5, java.util.concurrent.TimeUnit.SECONDS))
        val job = launch(Dispatchers.IO) { runCatching { http().get("a", Ping.serializer(), authenticated = false) } }
        delay(300); val t0 = System.nanoTime(); job.cancelAndJoin()
        assertTrue((System.nanoTime() - t0) / 1_000_000 < 2_000)
    }
    @Test fun absolutePathsAreRefused() { assertFailsWith<IllegalArgumentException> { http().url("https://evil.example/x") } }
}
