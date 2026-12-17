package app.helix.cinema.helix

import app.helix.cinema.*
import app.helix.data.HelixApi
import app.helix.network.HelixHttp
import kotlinx.coroutines.runBlocking
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import kotlin.test.*

/** The production CulturalSource: honest off state, Home-decided availability, nothing invented, https-only links. */
class HelixCulturalTest {
    private lateinit var server: MockWebServer
    @BeforeTest fun up() { server = MockWebServer().apply { start() } }
    @AfterTest fun down() { server.shutdown() }
    private fun ok(s: String) = MockResponse().setBody("""{"ok":true,"data":$s}""")
    private val api get() = HelixApi(HelixHttp(server.url("/")))
    private fun culture() = HelixCultural(api) { cards -> cards.associate { it.id to "t-${it.id}" } }
    private val credit = """"attribution":{"required":true,"producerName":"Synthetic Publisher","statement":"s","url":"https://publisher.example.invalid/"},"source":{"generation":2,"asOf":"2027-01-10T00:00:00Z","ageDays":40,"mayBeOutdated":true,"note":"n"},"outbound":{"url":"https://publisher.example.invalid/","label":"Open on Synthetic Publisher"}"""

    @Test fun bridgeOffIsOffEverywhereAndHiddenTitlesLookTheSame() = runBlocking {
        repeat(4) { server.enqueue(MockResponse().setResponseCode(404).setBody("""{"ok":false,"error":"Not found"}""")) }
        val c = culture()
        assertTrue(c.home() is Intel.Off); assertTrue(c.pathway("p") is Intel.Off)
        assertTrue(c.context("hidden", null) is Intel.Off); assertTrue(c.useInSuggestions() is Intel.Off)
    }

    @Test fun noCultureHostIsOff() = runBlocking {
        assertTrue(NoCulture.home() is Intel.Off); assertTrue(NoCulture.context("x", null) is Intel.Off)
    }

    @Test fun pathwayKeepsOrderResolvesOnlyListedCopiesAndSkipsUnknownSteps() = runBlocking {
        server.enqueue(ok("""{"pathway":{"id":"pw1","title":"The Lamp Years"},"steps":[
            {"id":"s2","position":2,"type":"work","work":{"id":"w2","title":"Remake","family":"FILM_TV"},"availability":{"state":"unknown","items":["m9"],"reason":"r"}},
            {"id":"s0","position":0,"type":"section","title":"Coast"},
            {"id":"s1","position":1,"type":"work","work":{"id":"w1","title":"Lantern","year":1950,"family":"FILM_TV"},"availability":{"state":"available","items":["m1","m-unsent"]}},
            {"id":"s3","position":3,"type":"future"},{"id":"s4","position":4,"type":"note"}],
            "summary":{"stops":2,"inYourLibraries":1,"withdrawnStops":1},"next":{"stepId":"s1","mediaItemId":"m1"},"programmeItems":["m1"],
            "items":[{"id":"m1","kind":"movie","title":"Lantern"}],$credit}"""))
        val p = (culture().pathway("pw1") as Intel.Ok).value
        assertEquals(listOf("Section", "Work", "Work"), p.stops.map { it::class.simpleName })
        val lantern = p.stops[1] as PathwayStop.Work
        assertEquals(CulturalAvailability.Available, lantern.availability); assertEquals(listOf("t-m1"), lantern.titleIds)
        val remake = p.stops[2] as PathwayStop.Work
        assertEquals(CulturalAvailability.Unknown, remake.availability); assertTrue(remake.titleIds.isEmpty(), "an unconfirmed copy never becomes a playable stop")
        assertEquals("t-m1", p.nextTitleId); assertEquals(listOf("t-m1"), p.programmeTitleIds); assertEquals(1, p.withdrawnStops)
        assertEquals("From Synthetic Publisher · updated 2027-01-10 · may be out of date", p.credit.line)
        assertEquals("publisher.example.invalid", p.credit.outbound!!.host)
    }

    @Test fun unknownAvailabilityValueIsNotInLibrariesNeverAvailable() {
        assertEquals(CulturalAvailability.NotInLibraries, CulturalAvailability.of("future_state"))
        assertEquals(CulturalAvailability.NotInLibraries, CulturalAvailability.of(null))
    }

    @Test fun onlyHttpsLinksAreOffered() {
        assertNull(OutboundLink.of("http://publisher.example.invalid/", "x")); assertNull(OutboundLink.of("javascript:alert(1)", "x"))
        assertNull(OutboundLink.of("intent://x", "x")); assertNotNull(OutboundLink.of("https://publisher.example.invalid/", "x"))
    }

    @Test fun contextMapsClaimsEntitiesAndRelatedWorks() = runBlocking {
        server.enqueue(ok("""{"work":{"id":"w1","title":"Lantern","year":1950,"family":"FILM_TV","originalTitle":"La Linterna","primaryLanguage":"es"},
            "titles":[{"text":"La Linterna","aliasType":"ORIGINAL","language":"es"},{"text":"Lantern","aliasType":"PRIMARY"}],
            "entities":[{"id":"e1","kind":"ERA","name":"Lamp Years","predicate":"BELONGS_TO_ERA"}],
            "claims":[{"id":"c1","kind":"INTERPRETIVE","interpretive":true,"text":"t","confidence":"MEDIUM","sources":[{"label":"Archive","type":"ARCHIVE","link":"SUPPORTS","url":"http://insecure.invalid/"}]}],
            "appearsIn":[{"id":"pw1","title":"The Lamp Years"}],"relatedElsewhere":[{"id":"w5","title":"The Lantern Novel","family":"LITERATURE","predicate":"ADAPTED_FROM","direction":"outgoing","creators":["A. Writer"]}],
            "linkedBy":"administrator","canReviewLink":false,$credit}"""))
        val c = (culture().context("m1", "es") as Intel.Ok).value
        assertEquals(listOf("La Linterna"), c.altTitles); assertEquals("Era", CulturalText.predicate(c.entities.single().predicate!!))
        assertEquals("PUBLISHED INTERPRETATION", CulturalText.claimLabel(c.claims.single())); assertNull(c.claims.single().sources.single().link)
        assertEquals("Adapted from", CulturalText.predicate(c.relatedElsewhere.single().predicate)); assertEquals("Book", CulturalText.family("LITERATURE"))
        assertEquals("Some new thing", CulturalText.predicate("SOME_NEW_THING"))
    }

    @Test fun switchRoundTripsAndFailuresAreHonest() = runBlocking {
        server.enqueue(ok("""{"useInSuggestions":false}"""))
        assertEquals(false, (culture().setUseInSuggestions(false) as Intel.Ok).value)
        repeat(4) { server.enqueue(MockResponse().setResponseCode(503).setBody("""{"ok":false,"error":"busy"}""")) }
        assertTrue(culture().useInSuggestions() is Intel.Failed)
    }

    @Test fun constellationPublishedWorksAndCuratorReasonsAreMapped() = runBlocking {
        val intel = HelixIntelligence(api) { cards -> cards.associate { it.id to it.id } }
        server.enqueue(ok("""{"focus":{"id":"m1","type":"title","label":"Lantern"},"nodes":[],"edges":[],"items":[],
            "culturalNodes":[{"id":"work:w9","workId":"w9","label":"Harbour of Lamps","year":1966,"family":"FILM_TV","availability":"unknown"}],
            "culturalEdges":[{"id":"x","from":"work:w9","to":"m1","relation":"REMAKE_OF","provenance":"cultural"},{"id":"y","from":"work:w9","to":"m-not-on-map","relation":"REFERENCES","provenance":"cultural"}]}"""))
        val v = (intel.constellation("title:m1") as Intel.Ok).value
        val w = v.published.single(); assertEquals("Harbour of Lamps", w.label); assertEquals("Lantern", w.toTitle); assertEquals(CulturalAvailability.Unknown, w.availability)
        assertTrue(v.nodes.none { it.label == "Harbour of Lamps" }, "outside works never become titles on the map")
        server.enqueue(ok("""{"picks":[{"mediaItemId":"m1","reason":{"kind":"genre","genre":"Drama"},"published":[{"text":"The publisher places this in the Lamp current."},{"text":""}]}],"items":[{"id":"m1","kind":"movie","title":"Lantern"}],"publishedBy":"Synthetic Publisher"}"""))
        val d = (intel.curator() as Intel.Ok).value
        assertEquals(listOf("The publisher places this in the Lamp current."), d.picks.single().published); assertEquals("Synthetic Publisher", d.publishedBy)
    }
}
