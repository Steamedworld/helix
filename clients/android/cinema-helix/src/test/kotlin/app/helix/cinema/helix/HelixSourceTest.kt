package app.helix.cinema.helix

import app.helix.cinema.*
import app.helix.data.EpisodeInfo
import app.helix.data.EpisodeWatch
import app.helix.data.HelixApi
import app.helix.data.ItemCard
import app.helix.data.WatchState
import app.helix.network.HelixHttp
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import kotlinx.coroutines.delay
import okhttp3.mockwebserver.Dispatcher
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import okhttp3.mockwebserver.RecordedRequest
import kotlin.test.*

class HelixMappingTest {
    private val media: (String?) -> String? = { it?.let { u -> "https://home.test$u" } }

    @Test fun filmCardMapsWithoutInventingFields() {
        val t = HelixMapping.cardToTitle(ItemCard("m1", "movie", "Night Bus", 2021, "Overview", runtimeSeconds = 5400, genres = listOf("Drama"), backdropUrl = "/b.jpg", posterUrl = "/p.jpg"), media)
        assertEquals(TitleKind.Film, t.kind); assertEquals(90, t.runtimeMin); assertEquals("Drama", t.genre)
        assertEquals("", t.director); assertEquals("", t.country); assertEquals("", t.quality)
        assertEquals("https://home.test/b.jpg", t.art.backdrop); assertEquals(Framing.Clean, t.art.framing)
        assertEquals(listOf(HelixCinemaSource.HOME_ID), t.sources)
    }
    @Test fun posterOnlyArtIsProvisional() = assertEquals(Framing.Provisional, HelixMapping.cardToTitle(ItemCard("x", "movie", "X", posterUrl = "/p.jpg"), media).art.framing)
    @Test fun remoteCardsAreNotThisHome() = assertEquals(listOf("remote"), HelixMapping.cardToTitle(ItemCard("x", "movie", "X", remote = true), media).sources)
    @Test fun progressOnlyForStartedTitles() {
        assertNull(HelixMapping.cardProgress("a", ItemCard("a", "movie", "A", runtimeSeconds = 600)))
        val p = HelixMapping.cardProgress("a", ItemCard("a", "movie", "A", runtimeSeconds = 600, progress = app.helix.data.Progress(150.0, 600.0)))!!
        assertEquals(.25f, p.fraction, .001f); assertEquals(8, p.minutesLeft); assertEquals(ThreadState.Saved, p.state)
        assertEquals(ThreadState.Watched, HelixMapping.cardProgress("a", ItemCard("a", "movie", "A", progress = app.helix.data.Progress(completed = true)))!!.state)
    }
    @Test fun watchStateWithoutDurationIsNotAPlace() {
        assertNull(HelixMapping.watchProgress("a", WatchState(position_seconds = 10.0)))
        assertNull(HelixMapping.watchProgress("a", null))
        assertEquals(.5f, HelixMapping.watchProgress("a", WatchState(30.0, 60.0))!!.fraction, .001f)
    }
    @Test fun episodesCarryTheirOwnPlayableIdAndPlace() {
        val e = HelixMapping.episode(EpisodeInfo("ep2", 2, 1, "T", "Second", runtime = 1800, hasPlayableFile = true, watchState = EpisodeWatch(900.0, 1800.0)))
        assertEquals("ep2", e.id); assertEquals(.5f, e.fraction!!, .001f); assertTrue(e.playable); assertFalse(e.watched)
        val s = HelixMapping.seriesProgress("show", listOf(Episode(1, 1, "a", 30, "e1", watched = true), e))!!
        assertEquals(1 to 2, s.episode)
    }
    @Test fun laneIdsFollowTheWebAdapter() {
        assertEquals("continue", HelixMapping.laneId("continue", "r1")); assertEquals("recent", HelixMapping.laneId("recently_added", "r2")); assertEquals("r3", HelixMapping.laneId("genre", "r3"))
    }
}

/** The production source against a real HTTP server (MockWebServer), through the real HelixApi client. */
class HelixCinemaSourceTest {
    private lateinit var server: MockWebServer
    @BeforeTest fun up() { server = MockWebServer().apply { start() } }
    @AfterTest fun down() { server.shutdown() }
    private fun ok(json: String) = MockResponse().setBody("""{"ok":true,"data":$json}""")
    private val viewer = Member("u1", "Ann", "Member", me = true)

    private fun serve(routes: (String) -> MockResponse) { server.dispatcher = object : Dispatcher() { override fun dispatch(request: RecordedRequest) = routes(request.path!!.substringBefore('?')) } }
    private fun <T> load(check: (HelixCinemaSource) -> Boolean, body: (HelixCinemaSource) -> T): T = runBlocking {
        val src = HelixCinemaSource(HelixApi(HelixHttp(server.url("/"))), viewer, this)
        withTimeout(10_000) { while (!check(src)) delay(20) }
        body(src).also { coroutineContext[kotlinx.coroutines.Job]!!.children.forEach { it.cancel() } }
    }

    @Test fun anUnreachableHomeIsReportedAndNothingIsInvented() {
        serve { MockResponse().setResponseCode(503).setBody("""{"ok":false,"error":{"code":"unavailable","message":"down"}}""") }
        load({ it.homeState() == HomeState.Unreachable }) { s ->
            assertTrue(s.unavailableReason()!!.startsWith("Helix could not load your library."))
            assertTrue(s.titles().isEmpty()); assertTrue(s.lanes().isEmpty()); assertFalse(s.isDemo)
            assertEquals(listOf("This Home"), s.homes().map { it.name }); assertFalse(s.homes().single().reachable)
            assertTrue(s.leases().isEmpty() && s.devices().isEmpty())
        }
    }

    @Test fun anEmptyHomeIsEmptyNotDemonstration() {
        serve { p -> when (p) { "/api/v1/home" -> ok("""{"rows":[]}"""); "/api/v1/search" -> ok("""{"items":[],"total":0}"""); "/api/v1/genres" -> ok("[]"); else -> ok("""{"items":[],"total":0}""") } }
        load({ it.homeState() == HomeState.Empty }) { s -> assertTrue(s.titles().isEmpty()); assertNull(s.unavailableReason()) }
    }

    @Test fun lanesAndLibraryComeFromTheHome() {
        serve { p -> when (p) {
            "/api/v1/home" -> ok("""{"rows":[{"id":"r1","kind":"continue","title":"Continue watching","items":[{"id":"m1","kind":"movie","title":"Night Bus","runtimeSeconds":600,"progress":{"positionSeconds":300,"durationSeconds":600}},{"id":"e1","kind":"episode","title":"Ep","seasonNumber":1,"episodeNumber":2,"runtimeSeconds":1200,"progress":{"positionSeconds":600,"durationSeconds":1200}}]}]}""")
            "/api/v1/episodes/e1" -> ok("""{"id":"e1","showId":"s1","seasonId":"se1","showTitle":"Harbour"}""")
            "/api/v1/shows/s1" -> ok("""{"id":"s1","title":"Harbour","seasons":[]}""")
            "/api/v1/search" -> ok("""{"items":[{"id":"m1","kind":"movie","title":"Night Bus"},{"id":"s1","kind":"show","title":"Harbour"}],"total":2}""")
            "/api/v1/genres" -> ok("""[{"genre":"Drama","count":1}]""")
            else -> ok("""{"items":[],"total":0}""")
        } }
        load({ it.homeState() == HomeState.Normal }) { s ->
            assertEquals(listOf("m1", "s1"), s.lanes().single { it.id == "continue" }.titleIds)
            assertEquals(TitleKind.Series, s.title("s1")!!.kind)
            assertEquals(1 to 2, s.progress("s1")!!.episode)
            assertEquals(.5f, s.progress("m1")!!.fraction, .001f)
            assertEquals("s1", s.titleIdForPlay("e1")); assertEquals("m1", s.titleIdForPlay("m1"))
            assertEquals(listOf("Drama"), s.genres())
            assertEquals(setOf("m1", "s1"), s.library(LibraryQuery()).map { it.id }.toSet())
        }
    }
}
