package app.helix.data

import app.helix.model.HelixJson
import app.helix.network.ApiException
import app.helix.network.HelixHttp
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.*
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import java.io.File
import kotlin.test.*

/**
 * Wave IX native summary parity. The fixture is the real wire output of the Home's admin routes, pinned by the backend test
 * `adminNativeParity.test.ts`; the headline wording is compared against the web console's own source so the phone and the web
 * can never describe the same facts differently.
 */
class HomeHealthParityTest {
    private val repo = generateSequence(File("").absoluteFile) { it.parentFile }.first { File(it, "docs/wave-ix/fixtures/health-v1.json").exists() }
    private val fixture = Json.parseToJsonElement(File(repo, "docs/wave-ix/fixtures/health-v1.json").readText()).jsonObject
    private fun summary(key: String) = HelixJson.decodeFromString(AdminHealthSummary.serializer(), fixture[key]!!.toString())
    private fun findings() = HelixJson.decodeFromString(AdminFindingList.serializer(), fixture["findings"]!!.toString())

    @Test fun beforeTheFirstCheckTheHomeIsUnknownNeverHealthy() {
        val v = HomeHealthText.view(summary("unknown"))
        assertEquals(HealthTone.Unknown, v.tone); assertNull(v.lastCheckAt); assertTrue(v.checks.isEmpty()); assertTrue(v.findings.isEmpty())
        assertTrue("unknown rather than healthy" in v.headline); assertFalse("fine" in v.headline)
    }

    @Test fun theRealSummaryDecodesAndReadsTheSameAsTheWebWording() {
        val s = summary("attention"); val v = HomeHealthText.view(s, findings().findings)
        assertEquals(HealthTone.Action, v.tone); assertEquals("Something needs you.", v.headline)
        assertEquals("${s.summary.unresolved} unresolved: ${s.summary.bySeverity.action} need you, ${s.summary.bySeverity.attention} worth a look, ${s.summary.bySeverity.info} for information.", v.counts)
        assertEquals(findings().total, s.summary.unresolved, "native counts the same findings the web lists")
        assertTrue(v.findings.isNotEmpty()); assertEquals("action", v.findings.first().severity, "most urgent first")
        assertEquals(v.findings.map { it.severity }, v.findings.map { it.severity }.sortedBy { listOf("action", "attention", "info").indexOf(it) })
        assertTrue(v.findings.all { it.title.isNotBlank() && it.explanation.isNotBlank() })
        assertTrue(v.checks.isNotEmpty()); assertEquals(v.checks.map { it.name }, v.checks.map { it.name }.sorted())
    }

    @Test fun everyHeadlineIsWordForWordTheWebConsolesText() {
        val src = File(repo, "packages/frontend/src/cinema/screens/admin/Sections.tsx").readText()
        val block = src.substringAfter("const STATUS_TEXT").substringBefore("}\n")
        val web = Regex("""(\w+): '([^']*)'""").findAll(block).associate { it.groupValues[1] to it.groupValues[2] }
        assertEquals(HomeHealthText.headlines.keys, web.keys); assertEquals(HomeHealthText.headlines, web)
        assertTrue("need you, " in src && "worth a look, " in src && "for information." in src)
    }

    @Test fun anUnrecognisedStatusIsUnknownAndUnverifiedIsNotAllClear() {
        val odd = HomeHealthText.view(AdminHealthSummary(status = "futuristic"))
        assertEquals(HealthTone.Unknown, odd.tone); assertTrue("unknown" in odd.headline)
        val u = HomeHealthText.view(AdminHealthSummary(status = "unverified", summary = AdminCounts(unresolved = 2, unverified = 2, bySeverity = AdminSeverityCounts(attention = 2))))
        assertEquals(HealthTone.Unverified, u.tone); assertTrue("last known state" in u.headline); assertTrue("2 could not be re-checked last time." in u.counts)
    }

    @Test fun lastKnownAcknowledgedAndSnoozedAreMarkedNotHidden() {
        val f = listOf(AdminFinding("a", severity = "attention", status = "acknowledged", title = "A", verification = "unverified", firstSeenAt = "2026-01-02"),
            AdminFinding("b", severity = "action", status = "snoozed", title = "B", firstSeenAt = "2026-01-01"), AdminFinding("c", severity = "info", title = "C"))
        val v = HomeHealthText.view(AdminHealthSummary(status = "action"), f).findings
        assertEquals(listOf("b", "a", "c"), v.map { it.id })
        assertTrue(v[0].snoozed && !v[0].lastKnownOnly); assertTrue(v[1].acknowledged && v[1].lastKnownOnly); assertEquals("NEEDS YOU", v[0].severityLabel)
    }

    @Test fun agoIsPlainAndNeverGuessesAnUnreadableTime() {
        val now = java.time.Instant.parse("2026-12-12T12:00:00Z").toEpochMilli()
        assertEquals("just now", HomeHealthText.ago("2026-12-12T11:59:40Z", now)); assertEquals("12 min ago", HomeHealthText.ago("2026-12-12T11:48:00Z", now))
        assertEquals("3 h ago", HomeHealthText.ago("2026-12-12T09:00:00Z", now)); assertEquals("5 days ago", HomeHealthText.ago("2026-12-07T12:00:00Z", now))
        assertEquals("at an unknown time", HomeHealthText.ago("yesterday", now)); assertEquals("at an unknown time", HomeHealthText.ago(null, now))
    }

    @Test fun anOlderOrNewerHomeNeverBreaksDecoding() {
        val s = HelixJson.decodeFromString(AdminHealthSummary.serializer(), """{"status":"ok","future":{"x":1},"summary":{"unresolved":0,"newField":3},"attention":[],"lastCheck":{"startedAt":"t","probes":{"p":{"status":"ok","extra":1}}}}""")
        assertEquals("ok", s.status); assertEquals("p", HomeHealthText.view(s).checks.single().name)
    }
}

/** The two administration calls are plain GETs; a member who is not an administrator gets the Home's refusal, which is surfaced as such. */
class AdminApiTest {
    private lateinit var server: MockWebServer
    @BeforeTest fun up() { server = MockWebServer().apply { start() } }
    @AfterTest fun down() { server.shutdown() }
    private fun api() = HelixApi(HelixHttp(server.url("/")))

    @Test fun summaryAndFindingsAreReadOnlyGets() = runBlocking {
        server.enqueue(MockResponse().setBody("""{"ok":true,"data":{"status":"ok","summary":{},"attention":[],"lastCheck":null}}"""))
        assertEquals("ok", api().adminHealthSummary().status)
        server.enqueue(MockResponse().setBody("""{"ok":true,"data":{"findings":[],"total":0}}"""))
        assertEquals(0, api().adminFindings(10).total)
        val a = server.takeRequest(); val b = server.takeRequest()
        assertEquals("GET", a.method); assertEquals("/api/v1/admin/health/summary", a.path)
        assertEquals("GET", b.method); assertTrue(b.path!!.startsWith("/api/v1/admin/health/findings?") && "status=unresolved" in b.path!! && "limit=10" in b.path!!, b.path)
    }

    @Test fun aMemberWhoIsNotAnAdministratorIsRefusedAndNothingIsShownInPlace() = runBlocking {
        server.enqueue(MockResponse().setResponseCode(403).setBody("""{"ok":false,"error":"Administrator access required"}"""))
        assertFailsWith<ApiException.Forbidden> { api().adminHealthSummary() }
        Unit
    }
}
