package app.helix.data

import app.helix.network.ApiException
import app.helix.network.HelixHttp
import kotlinx.coroutines.runBlocking
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import kotlin.test.*

/** Wire contract of Helix Intelligence (docs/wave-viii/NATIVE_API.md) against a real HTTP server. */
class IntelligenceApiTest {
    private lateinit var server: MockWebServer
    @BeforeTest fun up() { server = MockWebServer().apply { start() } }
    @AfterTest fun down() { server.shutdown() }
    private fun api() = HelixApi(HelixHttp(server.url("/")))
    private fun body(s: String) = MockResponse().setBody("""{"ok":true,"data":$s}""")

    @Test fun capabilitiesDefaultToOffAndIgnoreUnknownFields() = runBlocking {
        server.enqueue(body("""{"mode":"lexical","semantic":false,"similar":false,"future":1}"""))
        val c = api().discoveryCaps(); assertEquals("lexical", c.mode); assertFalse(c.constellations || c.curator || c.ask)
        server.enqueue(body("""{"mode":"hybrid","semantic":true,"similar":true,"constellations":true,"curator":true,"ask":true}"""))
        assertTrue(api().discoveryCaps().ask)
    }

    @Test fun explainedSearchAsksForTheModeAndDecodesWhyAndDegraded() = runBlocking {
        server.enqueue(body("""{"items":[{"id":"m1","kind":"movie","title":"Night Bus","why":{"by":["text","meaning"],"terms":["bus"],"fields":["title"],"similarity":0.71}},{"id":"m2","kind":"movie","title":"Other"}],"total":2,"degraded":"semantic_unavailable","providers":["x"]}"""))
        val r = api().searchExplained("night bus", "hybrid", listOf("movie", "show"))
        val p = server.takeRequest().path!!
        assertTrue("mode=hybrid" in p && "explain=1" in p && "kind=movie%2Cshow" in p && "q=night+bus" in p || "q=night%20bus" in p, p)
        assertEquals(listOf("text", "meaning"), r.items[0].why!!.by); assertEquals(0.71, r.items[0].why!!.similarity)
        assertNull(r.items[1].why); assertEquals("semantic_unavailable", r.degraded)
        assertEquals("m1", r.items[0].card().id)
    }

    @Test fun interpretedSearchIsOptInAndCarriesEditsAndUnderstanding() = runBlocking {
        server.enqueue(body("""{"items":[],"total":0}"""))
        api().searchExplained("grief dramas", "strong")
        assertFalse(server.takeRequest().path!!.contains("interpret"), "plain discovery never asks the Home to interpret")
        server.enqueue(body("""{"items":[{"id":"m1","kind":"movie","title":"Long Mourning","reasons":[{"kind":"year","text":"Released 1995.","truth":"fact"},{"kind":"theme","text":"Tagged grief.","truth":"inferred","evidence":[{"field":"overview","snippet":"a widow"}]}]}],"total":1,"providers":["planner"],"intent":"discovery",
            "interpretation":{"intent":"discovery","summary":"1 title","understood":[{"id":"theme:grief","kind":"theme","label":"Grief and loss"},{"id":"exclude-genre:War","kind":"exclude","label":"Without War"}],"removed":["year"],"unsupported":["mood"],"notices":["runtime_known_only"],"relaxations":[{"drop":"the years","total":3}],"future":true}}"""))
        val r = api().searchExplained("grief dramas", "strong", listOf("movie", "show"), interpret = true, drop = listOf("year", "genre:Science Fiction"), yearFrom = 1990, maxMinutes = 120)
        val p = server.takeRequest().path!!
        assertTrue("interpret=1" in p && "nl_year_from=1990" in p && "nl_max_minutes=120" in p && "nl_year_to" !in p, p)
        assertTrue(p.contains("drop=year%7Cgenre"), p)
        assertEquals("discovery", r.intent); val i = r.interpretation!!
        assertEquals(listOf("theme:grief", "exclude-genre:War"), i.understood.map { it.id }); assertEquals(listOf("year"), i.removed); assertEquals(listOf("mood"), i.unsupported)
        assertEquals(listOf("fact", "inferred"), r.items[0].reasons.map { it.truth }); assertEquals("a widow", r.items[0].reasons[1].evidence.single().snippet)
    }

    @Test fun similarUsesTheIdAsAPathSegmentOnly() = runBlocking {
        server.enqueue(body("""{"items":[{"id":"b","kind":"movie","title":"B","why":{"method":"metadata","shared":{"genres":["Drama"],"people":[]}}}],"method":"metadata"}"""))
        val r = api().similar("../admin"); assertFalse(server.takeRequest().path!!.contains("/../"))
        assertEquals(listOf("Drama"), r.items.single().why!!.shared!!.genres); assertEquals("metadata", r.method)
    }

    @Test fun constellationDecodesEvidenceAndProvenance() = runBlocking {
        server.enqueue(body("""{"focus":{"id":"theme:grief","type":"theme","label":"Grief","count":3},"nodes":[{"id":"m1","type":"title","label":"Night Bus","year":2021}],
            "edges":[{"id":"e1","from":"theme:grief","to":"m1","relation":"theme","provenance":"inferred","strength":0.8,"band":"strong","explanation":"Wording points to Grief (inferred).","evidence":[{"itemId":"m1","field":"overview","snippet":"after the funeral"}]}],
            "items":[{"id":"m1","kind":"movie","title":"Night Bus"}],"coverage":{"titlesInScope":10,"classified":8,"withThemes":5},"notices":["sparse_metadata"],"unavailable":["mood"],"truncated":true,"taxonomyVersion":1}"""))
        val c = api().constellation("theme:grief", listOf("theme", "creator"))
        val p = server.takeRequest().path!!; assertTrue("focus=theme%3Agrief" in p && "relations=theme%2Ccreator" in p, p)
        assertEquals("after the funeral", c.edges.single().evidence.single().snippet); assertTrue(c.truncated); assertEquals(5, c.coverage.withThemes)
    }

    @Test fun constellationFromANewerHomeWithCulturalEdgesStillDecodes() = runBlocking {
        // Wave XI-B: the additive culturalEdges field and unknown relation/provenance strings must not break an older decoder.
        server.enqueue(body("""{"focus":{"id":"m1","type":"title","label":"A"},"nodes":[],"edges":[{"id":"e","from":"m2","to":"m1","relation":"remake_of","provenance":"cultural"}],
            "culturalEdges":[{"id":"c","from":"m2","to":"m1","relation":"remake_of","provenance":"cultural","workIds":{"from":"w2","to":"w1"},"source":{"generation":1,"asOf":null}}],"items":[],"futureField":{"x":1}}"""))
        val c = api().constellation("title:m1")
        assertEquals("cultural", c.edges.single().provenance); assertEquals("remake_of", c.edges.single().relation)
    }

    @Test fun curatorConsentIsAnExplicitPutAndResetIsADelete() = runBlocking {
        server.enqueue(body("""{"consent":true}""")); server.enqueue(body("""{"reset":true}""")); server.enqueue(body("""{"consent":true,"profile":null}"""))
        assertTrue(api().setCuratorConsent(true).consent)
        val put = server.takeRequest(); assertEquals("PUT", put.method); assertEquals("""{"enabled":true}""", put.body.readUtf8())
        assertTrue(api().resetCuratorProfile().reset); assertEquals("DELETE", server.takeRequest().method)
        assertNull(api().curatorProfile().profile)
    }

    @Test fun curatorPickReasonsDecode() = runBlocking {
        server.enqueue(body("""{"consent":true,"basis":"history","notices":[],"picks":[{"mediaItemId":"m1","score":1.2,"reason":{"kind":"theme","themeId":"grief","themeLabel":"Grief","becauseTitles":[{"id":"x","title":"Seen One"}]},"truth":"inferred","evidence":[{"field":"overview","snippet":"loss"}]}],"overlooked":[{"mediaItemId":"m2","score":1,"reason":{"kind":"overlooked","addedDaysAgo":90,"matched":"Drama"},"truth":"fact","evidence":[]}],"items":[]}"""))
        val c = api().curator(); assertEquals("Grief", c.picks.single().reason.themeLabel); assertEquals(90, c.overlooked.single().reason.addedDaysAgo)
    }

    @Test fun programmeOmitsUnsetFieldsFromTheBody() = runBlocking {
        server.enqueue(body("""{"themeId":"grief","themeLabel":"Grief","basis":"catalog","totalMinutes":180,"items":[{"mediaItemId":"m1","minutes":90}],"notices":[],"cards":[]}"""))
        api().programme(null, 300); assertEquals("""{"minutes":300}""", server.takeRequest().body.readUtf8())
    }

    @Test fun askSendsOnlyTheQuestionAndTheConversationAndEndsIt() = runBlocking {
        server.enqueue(body("""{"conversationId":"c1","turn":1,"mode":"basic","summary":"Found 1.","understood":[{"kind":"theme","label":"Grief"}],"unsupported":["mood"],"matches":[{"mediaItemId":"m1","score":1,"why":[{"kind":"theme","text":"About grief","truth":"inferred","evidence":[{"field":"overview","snippet":"loss"}]}]}],"total":1,"relaxations":[{"drop":"Grief","total":9}],"notices":["index_warming"],"items":[]}"""))
        val a = api().ask("grief", null); assertEquals("""{"query":"grief"}""", server.takeRequest().body.readUtf8())
        assertEquals("c1", a.conversationId); assertEquals(listOf("mood"), a.unsupported); assertEquals(9, a.relaxations.single().total)
        server.enqueue(body("""{"ended":true}""")); assertTrue(api().endAsk("c1").ended); assertEquals("DELETE", server.takeRequest().method)
    }

    @Test fun anEngineThatIsOffAnswers404AndSurfacesAsNotFound() {
        server.enqueue(MockResponse().setResponseCode(404))
        assertFailsWith<ApiException.NotFound> { runBlocking { api().curator() } }
    }
}
