package app.helix.cinema.helix

import app.helix.cinema.*
import app.helix.data.HelixApi
import app.helix.network.ApiException
import app.helix.network.HelixHttp
import kotlinx.coroutines.cancelAndJoin
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import kotlin.test.*

/** The production IntelligenceSource over a real HTTP server: mapping, honest failure states, and "nothing is invented". */
class HelixIntelligenceTest {
    private lateinit var server: MockWebServer
    @BeforeTest fun up() { server = MockWebServer().apply { start() } }
    @AfterTest fun down() { server.shutdown() }
    private fun ok(s: String) = MockResponse().setBody("""{"ok":true,"data":$s}""")
    /** Resolver that maps every card to itself, except episodes, which belong to "show-of-<id>". */
    private fun intel() = HelixIntelligence(HelixApi(HelixHttp(server.url("/")))) { cards -> cards.associate { it.id to if (it.kind == "episode") "show-of-${it.id}" else it.id } }

    @Test fun capabilitiesOfAnOlderHomeAreOffNotAnError() = runBlocking {
        server.enqueue(MockResponse().setResponseCode(404))
        val c = (intel().capabilities() as Intel.Ok).value; assertFalse(c.enabled); assertFalse(c.canUseMeaning)
    }
    @Test fun meaningIsOfferedOnlyWhenTheHomeSaysItIsAvailable() = runBlocking {
        server.enqueue(ok("""{"mode":"hybrid","semantic":false,"similar":true}"""))
        assertFalse((intel().capabilities() as Intel.Ok).value.canUseMeaning)
        server.enqueue(ok("""{"mode":"hybrid","semantic":true}"""))
        assertTrue((intel().capabilities() as Intel.Ok).value.canUseMeaning)
    }

    @Test fun engineOffIsOffAndTheMessageSaysSoPlainly() = runBlocking {
        server.enqueue(MockResponse().setResponseCode(404))
        val r = intel().curator(); assertTrue(r is Intel.Off); assertTrue((r as Intel.Off).why.contains("not turned on"))
    }
    @Test fun aMissingTitleIsMissingNotOff() = runBlocking {
        server.enqueue(MockResponse().setResponseCode(404).setBody("""{"ok":false,"error":"Not found"}"""))
        val r = intel().constellation("title:gone"); assertTrue(r is Intel.Failed && r.missing)
    }
    @Test fun anEndedConversationIsReportedAsEnded() = runBlocking {
        server.enqueue(MockResponse().setResponseCode(404).setBody("""{"ok":false,"error":"That conversation has ended"}"""))
        val r = intel().ask("again", "c1"); assertTrue(r is Intel.Failed && r.ended)
    }
    @Test fun rateLimitAndBusyAreHonest() = runBlocking {
        server.enqueue(MockResponse().setResponseCode(429).setBody("""{"ok":false,"error":"Too many questions. Try again in a minute."}"""))
        assertTrue((intel().ask("x", null) as Intel.Failed).limited)
        repeat(4) { server.enqueue(MockResponse().setResponseCode(503).setBody("""{"ok":false,"error":"busy"}""")) }
        assertTrue((intel().ask("x", null) as Intel.Failed).why.contains("busy"))
    }
    @Test fun anUnreachableHomeFailsWithoutFabricatingAnAnswer() = runBlocking {
        server.shutdown()
        val r = intel().discover("night", DiscoveryMode.Words); assertTrue(r is Intel.Failed)
        server = MockWebServer().apply { start() }
    }

    @Test fun discoveryKeepsTheHomesOrderCollapsesEpisodesAndCarriesWhy() = runBlocking {
        server.enqueue(ok("""{"items":[{"id":"e1","kind":"episode","title":"Ep","why":{"by":["text"],"terms":["bus"],"fields":["title"]}},{"id":"m2","kind":"movie","title":"B","why":{"by":["meaning"],"similarity":0.6}},{"id":"e1b","kind":"episode","title":"Ep2"}],"total":3,"degraded":"semantic_busy"}"""))
        val r = (intel().discover("bus", DiscoveryMode.Meaning) as Intel.Ok).value
        assertEquals(listOf("show-of-e1", "m2", "show-of-e1b"), r.hits.map { it.titleId })
        assertTrue(r.hits[0].why!!.byWords && !r.hits[0].why!!.byMeaning); assertTrue(r.hits[1].why!!.byMeaning)
        assertEquals("semantic_busy", r.degraded); assertNotNull(IntelText.degraded(r.degraded))
        assertEquals("Matched “bus” in title", IntelText.matchLine(r.hits[0].why))
        assertEquals("Close in meaning (inferred by the local model)", IntelText.matchLine(r.hits[1].why))
    }

    @Test fun interpretedSearchCarriesUnderstandingAndFactOrInferredReasons() = runBlocking {
        server.enqueue(ok("""{"items":[{"id":"m1","kind":"movie","title":"Long Mourning","reasons":[{"kind":"year","text":"Released 1995.","truth":"fact"},{"kind":"theme","text":"Tagged grief.","truth":"inferred"}]},{"id":"e1","kind":"episode","title":"Ep"}],"total":2,"intent":"discovery",
            "interpretation":{"understood":[{"id":"theme:grief","kind":"theme","label":"Grief and loss"}],"removed":["year"],"unsupported":["country"],"notices":[],"relaxations":[{"drop":"the years","total":4}]}}"""))
        val r = (intel().interpretedSearch("grief dramas from the 1990s", DiscoveryMode.Words, SearchEdits(drop = listOf("year"))) as Intel.Ok).value
        assertTrue(server.takeRequest().path!!.contains("interpret=1"))
        assertEquals(listOf("m1", "show-of-e1"), r.hits.map { it.titleId })
        assertEquals(listOf(false, true), r.hits[0].reasons.map { it.inferred })
        val u = r.understanding!!; assertTrue(u.discovery); assertEquals(listOf("Grief and loss"), u.understood.map { it.label })
        assertEquals(listOf("year"), u.removed); assertEquals(listOf("country"), u.unsupported); assertEquals(listOf("the years" to 4), u.relaxations)
    }
    @Test fun aTitleSearchReadsAsBeforeAndAnOffHomeIsOff() = runBlocking {
        server.enqueue(ok("""{"items":[{"id":"m1","kind":"movie","title":"Vault Night"}],"total":1,"intent":"known_item"}"""))
        val r = (intel().interpretedSearch("vault night", DiscoveryMode.Words, SearchEdits()) as Intel.Ok).value
        assertFalse(r.understanding!!.discovery); assertTrue(r.understanding!!.understood.isEmpty())
        server.enqueue(MockResponse().setResponseCode(404))
        assertTrue(intel().interpretedSearch("x y", DiscoveryMode.Words, SearchEdits()) is Intel.Off)
    }
    @Test fun aHostWithoutInterpretationSearchesWords() = runBlocking {
        // the interface default: hosts that never implemented interpretation keep plain discovery
        val plain = object : IntelligenceSource by NoIntelligence {}
        assertTrue(plain.interpretedSearch("grief dramas", DiscoveryMode.Words, SearchEdits()) is Intel.Off)
    }

    @Test fun constellationResolvesTitleNodesAndKeepsProvenance() = runBlocking {
        server.enqueue(ok("""{"focus":{"id":"theme:grief","type":"theme","label":"Grief"},"nodes":[{"id":"m1","type":"title","label":"Night Bus","year":2021},{"id":"creator:ann","type":"creator","label":"Ann"}],
            "edges":[{"id":"a","from":"theme:grief","to":"m1","relation":"theme","provenance":"inferred","strength":0.9,"band":"strong","explanation":"Wording points to Grief.","evidence":[{"field":"overview","snippet":"loss"}]},
                     {"id":"b","from":"creator:ann","to":"m1","relation":"creator","provenance":"verified","strength":1,"band":"strong","explanation":"Directed by Ann.","evidence":[]}],
            "items":[{"id":"m1","kind":"movie","title":"Night Bus"}],"coverage":{"titlesInScope":5,"classified":4,"withThemes":2},"notices":[],"unavailable":[],"truncated":false}"""))
        val v = (intel().constellation("theme:grief") as Intel.Ok).value
        assertEquals("m1", v.nodes.first { it.type == "title" }.titleId); assertNull(v.nodes.first { it.type == "creator" }.titleId)
        assertEquals(Provenance.Inferred, v.edges[0].provenance); assertEquals(Provenance.Fact, v.edges[1].provenance)
        assertEquals("loss", v.edges[0].evidence.single().snippet)
    }

    @Test fun unknownProvenanceAndRelationFromANewerHomeAreShownAsUnrecognised() = runBlocking {
        // Wave XI-B: a newer Home may send a cultural relationship ("remake_of", "cultural") and a separate culturalEdges field.
        server.enqueue(ok("""{"focus":{"id":"m1","type":"title","label":"Night Bus"},"nodes":[{"id":"m1","type":"title","label":"Night Bus"},{"id":"m2","type":"title","label":"Night Bus"}],
            "edges":[{"id":"a","from":"m2","to":"m1","relation":"remake_of","provenance":"cultural","strength":1,"band":"strong","explanation":"x","evidence":[]},
                     {"id":"b","from":"m2","to":"m1","relation":"theme","provenance":"inferred","strength":0.5,"band":"weak","explanation":"y","evidence":[]}],
            "culturalEdges":[{"id":"cultural:remake_of:m2:m1","from":"m2","to":"m1","relation":"remake_of","provenance":"cultural","workIds":{"from":"w2","to":"w1"},"source":{"generation":3,"asOf":null}}],
            "items":[{"id":"m1","kind":"movie","title":"Night Bus"},{"id":"m2","kind":"movie","title":"Night Bus"}],"coverage":{},"notices":[],"unavailable":[],"truncated":false}"""))
        val v = (intel().constellation("title:m1") as Intel.Ok).value
        assertEquals(Provenance.Unknown, v.edges[0].provenance); assertEquals(Provenance.Inferred, v.edges[1].provenance)
        assertEquals("UNRECOGNISED", IntelText.provenance(v.edges[0].provenance))
        assertEquals("Remake of", IntelText.relationLabel(v.edges[0].relation))
    }

    @Test fun curatorReasonsAreBuiltFromTheHomesFactsOnly() = runBlocking {
        server.enqueue(ok("""{"consent":true,"basis":"history","notices":["index_warming"],"picks":[{"mediaItemId":"m1","reason":{"kind":"theme","themeLabel":"Grief","becauseTitles":[{"id":"x","title":"Seen One"},{"id":"y","title":"Seen Two"}]},"truth":"inferred","evidence":[{"field":"overview","snippet":"loss"}]},{"mediaItemId":"gone","reason":{"kind":"genre","genre":"Drama"},"truth":"fact","evidence":[]}],
            "overlooked":[{"mediaItemId":"m3","reason":{"kind":"overlooked","addedDaysAgo":40,"matched":"Drama"},"truth":"fact","evidence":[]}],"items":[{"id":"m1","kind":"movie","title":"A"},{"id":"m3","kind":"movie","title":"C"}]}"""))
        val v = (intel().curator() as Intel.Ok).value
        assertEquals(listOf("m1"), v.picks.map { it.titleId }) // the card the Home did not send is not shown
        assertEquals("Matches a theme you return to: Grief. You watched Seen One and Seen Two.", v.picks.single().reason); assertTrue(v.picks.single().inferred)
        assertEquals("Added 40 days ago and never started. Matches Drama.", v.overlooked.single().reason); assertFalse(v.overlooked.single().inferred)
    }

    @Test fun exclusionCodesGetTheirOwnSentencesAndAreNeverReportedAsMissingMetadata() {
        val codes = listOf("mood", "exclusion", "genre_gaps")
        assertEquals(listOf("mood"), IntelText.missing(codes))
        assertEquals(2, IntelText.exclusionLines(codes).size)
        assertTrue(IntelText.exclusionLines(codes)[0].contains("could not match part of what you asked to leave out"))
        assertTrue(IntelText.exclusionLines(codes)[1].contains("list no genre"))
        assertTrue(IntelText.exclusionLines(listOf("mood", "country")).isEmpty())
    }

    @Test fun askMapsEverythingTheHomeSaidIncludingWhatItCannotAnswer() = runBlocking {
        server.enqueue(ok("""{"conversationId":"c1","turn":2,"mode":"basic","summary":"Found 1 of 4.","understood":[{"kind":"theme","label":"Grief"}],"unsupported":["mood","awards"],"matches":[{"mediaItemId":"m1","score":1,"why":[{"kind":"theme","text":"About grief","truth":"inferred","evidence":[{"field":"overview","snippet":"loss"}]},{"kind":"genre","text":"Drama","truth":"fact","evidence":[]}]}],"total":4,"relaxations":[{"drop":"under two hours","total":9}],"notices":["runtime_known_only"],"items":[{"id":"m1","kind":"movie","title":"A"}]}"""))
        val a = (intel().ask("sad dramas", "c1") as Intel.Ok).value
        assertEquals("c1", a.conversationId); assertEquals(listOf("mood", "awards"), a.unsupported)
        assertEquals(listOf(true, false), a.matches.single().reasons.map { it.inferred }); assertEquals("loss", a.matches.single().reasons[0].evidence.single().snippet)
        assertEquals("under two hours" to 9, a.relaxations.single()); assertNotNull(IntelText.askNotice["runtime_known_only"])
        assertEquals("""{"query":"sad dramas","conversationId":"c1"}""", server.takeRequest().body.readUtf8())
    }

    @Test fun savingAProgrammeCreatesAPrivateManualCollectionThenAddsEachTitle() = runBlocking {
        server.enqueue(ok("""{"id":"col1"}""")); server.enqueue(ok("""{"added":true}""")); server.enqueue(ok("""{"added":true}"""))
        assertTrue(intel().saveProgramme("Grief", listOf("m1", "m2")) is Intel.Ok)
        val create = server.takeRequest(); assertEquals("/api/v1/collections", create.path); val b = create.body.readUtf8()
        assertTrue("\"visibility\":\"private\"" in b && "\"kind\":\"manual\"" in b, b)
        assertEquals("/api/v1/collections/col1/items", server.takeRequest().path); assertEquals("""{"media_item_id":"m2"}""", run { server.takeRequest().body.readUtf8() })
    }
    // ---- Wave VIII-R security review: Android adapter error handling --------------------------------------------------------
    @Test fun aHiddenOrMissingSimilarSeedIsMissingNotOff() = runBlocking {
        server.enqueue(MockResponse().setResponseCode(404).setBody("""{"ok":false,"error":"Media item not found"}"""))
        val r = intel().similar("hidden"); assertTrue(r is Intel.Failed && r.missing, "a 404 for one title must not read as 'Intelligence is off'")
    }
    @Test fun aFeatureOffAnswerStaysOffForEveryFeatureMessage() = runBlocking {
        for (m in listOf("Constellations are not enabled", "Personal Curator is not enabled", "Ask Helix is not enabled")) {
            server.enqueue(MockResponse().setResponseCode(404).setBody("""{"ok":false,"error":"$m"}"""))
            assertTrue(intel().themes() is Intel.Off, m)
        }
    }
    @Test fun aConflictOutsideAConversationIsNotAConversationLimit() = runBlocking {
        server.enqueue(MockResponse().setResponseCode(409).setBody("""{"ok":false,"error":"A collection with that name already exists"}"""))
        val r = intel().saveProgramme("Evening", listOf("m1")); assertTrue(r is Intel.Failed && !r.ended, "only a full conversation is 'ended'")
        server.enqueue(MockResponse().setResponseCode(409).setBody("""{"ok":false,"error":"A conversation holds up to 12 questions. Start a new one."}"""))
        val q = intel().ask("one more", "c1"); assertTrue(q is Intel.Failed && q.ended)
    }
    @Test fun anExpiredSessionAndAForbiddenAnswerNeverReadAsOff() = runBlocking {
        server.enqueue(MockResponse().setResponseCode(403).setBody("""{"ok":false,"error":"Forbidden"}"""))
        assertTrue(intel().curator() is Intel.Failed)
    }
    @Test fun endingAConversationDoesNotSwallowCancellation() = runBlocking {
        server.enqueue(MockResponse().setResponseCode(200).setHeadersDelay(2, java.util.concurrent.TimeUnit.SECONDS).setBody("""{"ok":true,"data":{"ended":true}}"""))
        val reachedAfter = java.util.concurrent.atomic.AtomicBoolean(false)
        val job = kotlinx.coroutines.GlobalScope.launch(kotlinx.coroutines.Dispatchers.IO) { intel().endAsk("c1"); reachedAfter.set(true) }
        assertNotNull(server.takeRequest(10, java.util.concurrent.TimeUnit.SECONDS))
        job.cancelAndJoin()
        assertFalse(reachedAfter.get(), "work after a cancelled endAsk must not run")
    }
    @Test fun endingAConversationIgnoresOrdinaryFailures() = runBlocking {
        server.enqueue(MockResponse().setResponseCode(500)); intel().endAsk("c1")
        server.shutdown(); intel().endAsk("c1") // unreachable Home: still returns normally
        server = MockWebServer().apply { start() }
    }
}

class ConstellationLayoutTest {
    private fun node(i: Int, type: String = "title") = ConstNode("n$i", type, "N$i", null, null, null, "n$i")
    private val focus = ConstNode("f", "title", "Focus", 2020, null, null, "f")
    private fun edge(i: Int, rel: String = "theme", s: Double = 1.0 - i / 100.0) = ConstEdge("e$i", "f", "n$i", rel, Provenance.Inferred, "strong", s, "x", emptyList())

    @Test fun nodesNeverLeaveTheSquareNorOverlapAtTheLimit() {
        val nodes = (0 until 40).map { node(it) }; val edges = (0 until 40).map { edge(it, if (it % 3 == 0) "theme" else "creator") }
        val side = 520f; val gap = 46f
        val placed = ConstellationLayout.place(focus, nodes, edges, side, gap)
        assertEquals(side / 2, placed[0].x); assertEquals(side / 2, placed[0].y)
        placed.forEach { assertTrue(it.x in 0f..side && it.y in 0f..side, "$it") }
        for (i in placed.indices) for (j in i + 1 until placed.size) {
            val d = kotlin.math.hypot(placed[i].x - placed[j].x, placed[i].y - placed[j].y)
            assertTrue(d >= gap * 0.85f, "nodes $i and $j are only $d apart")
        }
        assertEquals(41, placed.size)
    }
    @Test fun layoutIsDeterministicAndStrongestConnectionsAreNearest() {
        val nodes = (0 until 12).map { node(it) }; val edges = (0 until 12).map { edge(it) }
        val a = ConstellationLayout.place(focus, nodes, edges, 400f, 40f); val b = ConstellationLayout.place(focus, nodes, edges, 400f, 40f)
        assertEquals(a, b)
        val dist = { p: Placed -> kotlin.math.hypot(p.x - 200f, p.y - 200f) }
        assertTrue(dist(a.first { it.node.id == "n0" }) <= dist(a.first { it.node.id == "n11" }))
    }
    @Test fun aSmallMapOmitsNothingItCannotShowSilently() {
        val nodes = (0 until 40).map { node(it) }; val edges = (0 until 40).map { edge(it) }
        val placed = ConstellationLayout.place(focus, nodes, edges, 300f, 56f)
        val omitted = ConstellationLayout.omitted(nodes, focus, placed)
        assertEquals(40, (placed.size - 1) + omitted) // every node is either on the map or counted as omitted (the list view shows it)
    }
    @Test fun noConnectionsMeansOnlyTheFocus() = assertEquals(1, ConstellationLayout.place(focus, emptyList(), emptyList(), 300f, 40f).size)
    @Test fun nodesNotConnectedToTheFocusAreNeverInvented() {
        val placed = ConstellationLayout.place(focus, listOf(node(1), node(2)), listOf(edge(1)), 300f, 40f)
        assertEquals(setOf("f", "n1"), placed.map { it.node.id }.toSet())
    }
}
