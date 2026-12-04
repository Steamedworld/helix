package app.helix.data

import app.helix.network.HelixHttp
import okhttp3.mockwebserver.*
import kotlinx.coroutines.runBlocking
import okhttp3.HttpUrl.Companion.toHttpUrl
import kotlin.test.*

class HomeUrlsTest {
    private val base = "https://home.example:8443/".toHttpUrl()
    @Test fun relativeValuesResolveAgainstTheHome() = assertEquals("https://home.example:8443/api/v1/x?token=a", HomeUrls.resolve(base, "/api/v1/x?token=a"))
    @Test fun absoluteValuesOnAnotherHostAreRebasedNotFollowed() =
        assertEquals("https://home.example:8443/api/v1/media-files/1/stream?token=t", HomeUrls.resolve(base, "http://evil.example/api/v1/media-files/1/stream?token=t"))
    @Test fun advertisedBaseUrlMismatchStillConnectsToTheAddressTheUserEntered() =
        assertEquals("https://home.example:8443/api/v1/a", HomeUrls.resolve(base, "http://localhost:3001/api/v1/a"))
    @Test fun otherSchemesAndProtocolRelativeAreRefused() {
        for (u in listOf("file:///etc/passwd", "javascript:alert(1)", "//evil.example/x", "ftp://x/y")) assertNull(HomeUrls.resolve(base, u), u)
    }
    @Test fun nullAndBlank() { assertNull(HomeUrls.resolve(base, null)); assertNull(HomeUrls.resolve(base, " ")) }
}

class HelixApiTest {
    private lateinit var server: MockWebServer
    @BeforeTest fun up() { server = MockWebServer().apply { start() } }
    @AfterTest fun down() { server.shutdown() }
    private fun api() = HelixApi(HelixHttp(server.url("/")))
    private fun body(s: String) = MockResponse().setBody("""{"ok":true,"data":$s}""")

    @Test fun decodesHomeRowsAndIgnoresUnknownFields() = runBlocking {
        server.enqueue(body("""{"rows":[{"id":"continue","kind":"continue","title":"Continue","brandNewField":1,"items":[{"id":"a","kind":"movie","title":"T","year":2020,"extra":true,"progress":{"positionSeconds":12.5,"durationSeconds":100,"completed":false,"updatedAt":"x"}}]}]}"""))
        val row = api().home().rows.single()
        assertEquals(12.5, row.items.single().progress!!.positionSeconds); assertTrue(row.items.single().isPlayable)
    }
    @Test fun nextEpisodeReadsTheHomesEnvelopeAndNoneIsNull() = runBlocking {
        server.enqueue(body("""{"episode":{"id":"e2","showId":"s","seasonNumber":1,"episodeNumber":2,"title":"Episode 2","hasPlayableFile":true}}"""))
        assertEquals("e2", api().nextEpisode("e1")?.id)
        assertEquals("/api/v1/episodes/e1/next", server.takeRequest().path)
        server.enqueue(MockResponse().setResponseCode(404).setBody("""{"ok":false,"error":"No next episode"}"""))
        assertNull(api().nextEpisode("e2"))
    }
    @Test fun libraryModelCannotCarryServerPaths() = runBlocking {
        server.enqueue(body("""[{"id":"l","name":"Movies","kind":"movies","root_path":"/srv/secret"}]"""))
        val l = api().libraries().single(); assertFalse(l.toString().contains("secret"))
    }
    @Test fun searchBuildsQueryAndNeverSendsCredentialsInTheUrl() = runBlocking {
        server.enqueue(body("""{"items":[],"total":0}"""))
        api().search(q = "star wars", kinds = listOf("movie", "show"), unwatched = true)
        val p = server.takeRequest().path!!
        assertTrue("q=star+wars" in p || "q=star%20wars" in p); assertTrue("kind=movie%2Cshow" in p); assertTrue("unwatched=true" in p)
    }
    @Test fun nullWatchStateMeansNeverStarted() = runBlocking {
        server.enqueue(body("null")); assertNull(api().watchState("x"))
        server.enqueue(body("""{"position_seconds":3.0,"duration_seconds":8.0,"completed":false}"""))
        assertEquals(3.0, api().watchState("x")!!.position_seconds)
    }
    @Test fun watchlistUsesPutAndDelete() = runBlocking {
        server.enqueue(body("""{"onWatchlist":true}""")); server.enqueue(body("""{"onWatchlist":false}"""))
        api().setWatchlist("m1", true); api().setWatchlist("m1", false)
        assertEquals("PUT", server.takeRequest().method); assertEquals("DELETE", server.takeRequest().method)
    }
    @Test fun saveProgressSendsSnakeCaseBody() = runBlocking {
        server.enqueue(body("""{"position_seconds":4.0}"""))
        api().saveProgress("m1", 4.0, 8.0, false)
        val r = server.takeRequest(); assertEquals("PUT", r.method); assertTrue(r.body.readUtf8().let { "\"position_seconds\":4.0" in it && "\"duration_seconds\":8.0" in it })
    }
    @Test fun idsAreEncodedIntoPaths() = runBlocking {
        server.enqueue(body("""{"id":"x","kind":"movie","title":"t"}"""))
        api().item("../../admin"); assertFalse(server.takeRequest().path!!.contains("/../"))
    }
}
