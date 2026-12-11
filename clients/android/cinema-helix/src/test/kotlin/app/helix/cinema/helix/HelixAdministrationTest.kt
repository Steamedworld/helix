package app.helix.cinema.helix

import app.helix.cinema.*
import app.helix.data.HelixApi
import app.helix.network.HelixHttp
import kotlinx.coroutines.runBlocking
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import kotlin.test.*

/** The production AdministrationSource over a real HTTP server: read-only, honest when unknown, hidden from non-administrators. */
class HelixAdministrationTest {
    private lateinit var server: MockWebServer
    @BeforeTest fun up() { server = MockWebServer().apply { start() } }
    @AfterTest fun down() { server.shutdown() }
    private fun ok(s: String) = MockResponse().setBody("""{"ok":true,"data":$s}""")
    private fun admin() = HelixAdministration(HelixApi(HelixHttp(server.url("/")))) { java.time.Instant.parse("2026-12-12T12:00:00Z").toEpochMilli() }

    @Test fun aHomeThatHasNeverCheckedIsUnknownNotHealthy() = runBlocking {
        server.enqueue(ok("""{"status":"unknown","summary":{},"attention":[],"lastCheck":null}"""))
        server.enqueue(ok("""{"findings":[],"total":0}"""))
        val h = (admin().health() as Intel.Ok).value
        assertEquals(HealthLevel.Unknown, h.level); assertNull(h.lastChecked); assertTrue("unknown rather than healthy" in h.headline)
    }

    @Test fun findingsAreMappedWithTheirUncertaintyAndOrderedByUrgency() = runBlocking {
        val f = { id: String, sev: String, t: String -> """{"id":"$id","severity":"$sev","status":"open","title":"$t","explanation":"e","uncertainty":["u"],"remedies":[{"label":"l","guidance":"g"}],"firstSeenAt":"2026-12-01T00:00:00Z"}""" }
        server.enqueue(ok("""{"status":"action","summary":{"unresolved":2,"bySeverity":{"action":1,"attention":0,"info":1}},"attention":[],"lastCheck":{"startedAt":"2026-12-12T11:00:00Z","finishedAt":"2026-12-12T11:48:00Z","probes":{"b":{"status":"ok"},"a":{"status":"unavailable","errorCode":"deferred_busy"}}}}"""))
        server.enqueue(ok("""{"findings":[${f("1", "info", "Info")},${f("2", "action", "Act")}],"total":2}"""))
        val h = (admin().health() as Intel.Ok).value
        assertEquals(listOf("2", "1"), h.findings.map { it.id }); assertEquals("NEEDS YOU", h.findings[0].severityLabel)
        assertEquals(listOf("u"), h.findings[0].uncertainty); assertEquals(listOf("g"), h.findings[0].guidance)
        assertEquals("12 min ago", h.lastChecked); assertEquals(listOf("a", "b"), h.checks.map { it.name }); assertEquals("unavailable · deferred busy", h.checks[0].result)
    }

    @Test fun aMemberWhoIsNotAnAdministratorGetsNothing() = runBlocking {
        server.enqueue(MockResponse().setResponseCode(403).setBody("""{"ok":false,"error":"Administrator access required"}"""))
        assertTrue(admin().health() is Intel.Off)
    }

    @Test fun aHomeThatCannotBeReachedSaysSoAndOnlyReadsAreMade() = runBlocking {
        server.enqueue(MockResponse().setResponseCode(500))
        assertTrue(admin().health() is Intel.Failed)
        assertEquals("GET", server.takeRequest().method); assertEquals(1, server.requestCount)
    }

    @Test fun reviewBuildsFabricateNothing() = runBlocking { assertTrue(NoAdministration.health() is Intel.Off) }
}
