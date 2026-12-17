package app.helix.data

import app.helix.network.ApiException
import app.helix.network.HelixHttp
import kotlinx.coroutines.runBlocking
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import kotlin.test.*

/** Wire contract of the Wave XI member cultural routes (docs/wave-xi/NATIVE_API.md) against a real HTTP server. */
class CulturalApiTest {
    private lateinit var server: MockWebServer
    @BeforeTest fun up() { server = MockWebServer().apply { start() } }
    @AfterTest fun down() { server.shutdown() }
    private fun api() = HelixApi(HelixHttp(server.url("/")))
    private fun body(s: String) = MockResponse().setBody("""{"ok":true,"data":$s}""")

    @Test fun bridgeOffIsA404OnEveryRoute() = runBlocking {
        repeat(6) { server.enqueue(MockResponse().setResponseCode(404).setBody("""{"ok":false,"error":"Not found"}""")) }
        assertFailsWith<ApiException.NotFound> { api().culturalStatus() }
        assertFailsWith<ApiException.NotFound> { api().pathways() }
        assertFailsWith<ApiException.NotFound> { api().pathway("p") }
        assertFailsWith<ApiException.NotFound> { api().titleContext("m1") }
        assertFailsWith<ApiException.NotFound> { api().culturalEntity("e") }
        assertFailsWith<ApiException.NotFound> { api().culturalPreferences() }; Unit
    }

    @Test fun pathwayDecodesEveryStepTypeAndIgnoresUnknownFields() = runBlocking {
        server.enqueue(body("""{"pathway":{"id":"pw1","title":"The Lamp Years"},"steps":[
            {"id":"s0","position":0,"type":"section","title":"Coast"},
            {"id":"s1","position":1,"type":"work","work":{"id":"w1","title":"Lantern","year":1950,"family":"FILM_TV","format":"FILM"},"availability":{"state":"available","items":["m1"]},"narration":"Start here."},
            {"id":"s2","position":2,"type":"entity","entity":{"id":"e1","kind":"MOTIF","name":"Lamp"}},
            {"id":"s3","position":3,"type":"pause","narration":"Rest."},
            {"id":"s4","position":4,"type":"future","x":1}],
            "summary":{"stops":1,"inYourLibraries":1,"withdrawnStops":0},"next":{"stepId":"s1","mediaItemId":"m1"},"programmeItems":["m1"],
            "items":[{"id":"m1","kind":"movie","title":"Lantern"}],"attribution":{"required":true,"producerName":"Synthetic Publisher","statement":"x"},
            "source":{"generation":2,"asOf":"2027-01-10T00:00:00Z","ageDays":3,"mayBeOutdated":false,"note":"n"},"outbound":null,"futureField":true}"""))
        val p = api().pathway("pw 1")
        assertEquals("/api/v1/cultural/pathways/pw+1", server.takeRequest().path)
        assertEquals(5, p.steps.size); assertEquals("available", p.steps[1].availability!!.state); assertEquals("m1", p.next!!.mediaItemId)
        assertEquals("Synthetic Publisher", p.attribution.producerName); assertNull(p.outbound)
    }

    @Test fun contextSendsOnlyAWellFormedLanguage() = runBlocking {
        val ctx = """{"work":{"id":"w1","title":"Lantern","family":"FILM_TV"},"claims":[{"id":"c1","kind":"INTERPRETIVE","interpretive":true,"text":"t","confidence":"MEDIUM","sources":[{"label":"Archive","type":"ARCHIVE","link":"SUPPORTS","url":"https://example.invalid/a"}]}],"linkedBy":"administrator"}"""
        server.enqueue(body(ctx)); server.enqueue(body(ctx))
        val c = api().titleContext("m1", "es-ES")
        assertEquals("/api/v1/cultural/items/m1/context?lang=es-ES", server.takeRequest().path)
        assertTrue(c.claims.single().interpretive); assertEquals("https://example.invalid/a", c.claims.single().sources.single().url)
        api().titleContext("m1", "../x?y")
        assertEquals("/api/v1/cultural/items/m1/context", server.takeRequest().path)
    }

    @Test fun preferencesPutSendsTheExplicitValue() = runBlocking {
        server.enqueue(body("""{"useInSuggestions":true}"""))
        api().setCulturalPreferences(true)
        val r = server.takeRequest(); assertEquals("PUT", r.method); assertEquals("""{"useInSuggestions":true}""", r.body.readUtf8())
        server.enqueue(body("""{"useInSuggestions":false}"""))
        assertFalse(api().setCulturalPreferences(false).useInSuggestions)
    }

    @Test fun olderHomeWithoutCulturalFieldsStillDecodesConstellationAndCurator() = runBlocking {
        server.enqueue(body("""{"focus":{"id":"m1","type":"title","label":"A"}}"""))
        val c = api().constellation("title:m1"); assertTrue(c.culturalNodes.isEmpty() && c.culturalEdges.isEmpty())
        server.enqueue(body("""{"picks":[{"mediaItemId":"m1","reason":{"kind":"genre","genre":"Drama"}}]}"""))
        val d = api().curator(); assertTrue(d.picks.single().published.isEmpty()); assertNull(d.publishedBy)
    }

    @Test fun newerHomeCulturalFieldsDecode() = runBlocking {
        server.enqueue(body("""{"focus":{"id":"m1","type":"title","label":"A"},"culturalNodes":[{"id":"work:w9","workId":"w9","label":"Harbour of Lamps","year":1966,"family":"FILM_TV","availability":"not_in_libraries"}],
            "culturalEdges":[{"id":"x","from":"work:w9","to":"m1","relation":"REMAKE_OF","provenance":"cultural","workIds":{"from":"w9","to":"w1"},"source":{"generation":1,"asOf":null}}]}"""))
        val c = api().constellation("title:m1"); assertEquals("Harbour of Lamps", c.culturalNodes.single().label); assertEquals("work:w9", c.culturalEdges.single().from)
        server.enqueue(body("""{"picks":[{"mediaItemId":"m1","reason":{"kind":"genre"},"published":[{"entityId":"e1","kind":"MOTIF","name":"Lamp","becauseYouWatched":false,"text":"The publisher places this in “Lamp”."}]}],"publishedBy":"Synthetic Publisher"}"""))
        val d = api().curator(); assertEquals("Synthetic Publisher", d.publishedBy); assertEquals("MOTIF", d.picks.single().published.single().kind)
    }
}
