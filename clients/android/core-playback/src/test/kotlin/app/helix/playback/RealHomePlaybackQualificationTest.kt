package app.helix.playback

import app.helix.auth.*
import app.helix.data.*
import app.helix.model.DeviceInfo
import app.helix.network.*
import kotlinx.coroutines.*
import okhttp3.OkHttpClient
import okhttp3.Request
import org.junit.jupiter.api.Tag
import org.junit.jupiter.api.Test
import kotlin.test.*

/** Native data + playback logic against a REAL isolated Home with real (synthetic) media files. */
@Tag("real-home")
class RealHomePlaybackQualificationTest {
    private val url = System.getenv("HELIX_QUALIFY_URL").orEmpty(); private val pw = System.getenv("HELIX_QUALIFY_PASSWORD").orEmpty()
    private val dev = DevelopmentExceptions(setOf("127.0.0.1"))
    private val phone = DeviceInfo("Qualification phone", "android_phone")
    private val profile = ClientProfile(listOf("mp4", "mkv"), listOf("h264"), listOf("aac"), 1080, false)

    private suspend fun api(user: String): Pair<HelixApi, SessionManager> {
        check(url.isNotEmpty() && pw.isNotEmpty()) { "HELIX_QUALIFY_* not set" }
        val m = SessionManager(HomeAddress.parse(url, dev), InMemoryTokenStore()); m.signIn(user, pw, phone)
        return HelixApi(m.http) to m
    }
    private class Engine : PlayerEngine {
        override var listener: ((EngineEvent) -> Unit)? = null; override var positionMs = 0L; override var durationMs = 8_000L
        var prepared: Pair<String, Long>? = null
        override fun prepare(url: String, startMs: Long, subtitleUrl: String?, subtitleForced: Boolean) { prepared = url to startMs; positionMs = startMs }
        override fun play() {}; override fun pause() {}; override fun seekTo(ms: Long) { positionMs = ms }; override fun selectAudio(index: Int) {}
        override fun selectSubtitle(url: String?) {}; override fun release() {}
    }

    @Test fun browseSearchDetailsAndEpisodesAreRealAndScoped() = runBlocking {
        val (a, _) = api("qalice")
        val feed = a.home(); assertTrue(feed.rows.flatMap { it.items }.any { it.title == "Qualification Movie" })
        assertEquals(setOf("Movies", "Shows"), a.libraries().map { it.name }.toSet())
        val hit = a.search(q = "qualification").items.single { it.kind == "movie" }; assertEquals(2020, hit.year)
        assertEquals(1, a.search(q = "zzzznothing").items.size + 1)
        val show = a.shows().single(); val detail = a.show(show.id)
        val eps = a.episodes(detail.seasons.single().id); assertEquals(listOf(1, 2), eps.map { it.episodeNumber }); assertTrue(eps.all { it.hasPlayableFile })
        assertEquals("Qualification Movie", a.item(hit.id).title)
    }

    @Test fun watchlistHistoryAndHouseholdIsolation() = runBlocking {
        val (a, _) = api("qalice"); val (b, _) = api("qbob")
        val id = a.search(q = "tracks").items.single().id
        a.setWatchlist(id, true); assertTrue(a.onWatchlist(id)); assertTrue(a.watchlist().items.any { it.id == id })
        assertFalse(b.onWatchlist(id), "another member's watchlist is untouched"); assertTrue(b.watchlist().items.none { it.id == id })
        a.setWatchlist(id, false); assertFalse(a.onWatchlist(id))
        a.saveProgress(id, 2.0, 8.0); assertNull(b.watchState(id)); assertEquals(2.0, a.watchState(id)!!.position_seconds)
    }

    @Test fun connectSignInDiscoverSearchSelectPlaySeekResumeReturn() = runBlocking {
        val (a, _) = api("qalice")
        val movie = a.search(q = "qualification").items.single { it.kind == "movie" }
        val engine = Engine(); val scope = CoroutineScope(Dispatchers.Default + SupervisorJob())
        val c = PlaybackController(a, engine, { profile }, scope, PlaybackConfig(progressIntervalMs = 100))
        c.start(movie.id, resumeFromSeconds = 0.0)
        val (stream, start) = engine.prepared!!; assertEquals(0L, start)
        // the stream the Home signed is really there and seekable (Range)
        val ok = OkHttpClient().newCall(Request.Builder().url(stream).header("Range", "bytes=0-1023").build()).execute()
        assertTrue(ok.code == 206 || ok.code == 200, "stream status ${ok.code}"); assertTrue(ok.body!!.bytes().isNotEmpty())
        // play, seek, pause at a confirmed position, stop → persisted
        engine.positionMs = 1_000; engine.listener!!(EngineEvent.Ready); engine.listener!!(EngineEvent.IsPlaying(true, 1_000))
        c.seekTo(5_000); engine.listener!!(EngineEvent.IsPlaying(true, 5_000)); engine.listener!!(EngineEvent.IsPlaying(false, 5_000))
        c.stop()
        assertEquals(5.0, a.watchState(movie.id)!!.position_seconds, 0.5)
        // return to Home: Continue Watching now lists it with progress
        val cont = a.home().rows.firstOrNull { it.kind == "continue" }?.items.orEmpty()
        assertTrue(cont.any { it.id == movie.id && (it.progress?.positionSeconds ?: 0.0) >= 4.0 }, "continue row: $cont")
        // resume from the Home's own point, then restart
        val e2 = Engine(); val c2 = PlaybackController(a, e2, { profile }, scope); c2.start(movie.id)
        assertTrue(e2.prepared!!.second in 4_000..6_000, "resume at ${e2.prepared!!.second}")
        val e3 = Engine(); PlaybackController(a, e3, { profile }, scope).start(movie.id, resumeFromSeconds = 0.0); assertEquals(0L, e3.prepared!!.second)
        scope.cancel()
    }

    @Test fun anAttemptThatNeverPlaysDoesNotMoveStoredProgress() = runBlocking {
        val (a, _) = api("qalice"); val ep = a.episodes(a.show(a.shows().single().id).seasons.single().id).first()
        a.saveProgress(ep.id, 2.0, 6.0)
        val engine = Engine(); val scope = CoroutineScope(Dispatchers.Default + SupervisorJob())
        val c = PlaybackController(a, engine, { profile }, scope); c.start(ep.id, resumeFromSeconds = 5.0)
        engine.listener!!(EngineEvent.Buffering); c.stop()
        assertEquals(2.0, a.watchState(ep.id)!!.position_seconds, "stored progress unchanged"); scope.cancel()
    }

    @Test fun multiTrackMediaExposesRealAudioAndSubtitleChoices() = runBlocking {
        val (a, _) = api("qalice"); val id = a.search(q = "tracks").items.single().id
        val d = a.decide(id, DecisionRequest(ClientProfile(listOf("mkv", "mp4"), listOf("h264"), listOf("aac", "ac3"), 1080)))
        assertNotEquals("unsupported", d.strategy); assertEquals(2, d.audioTracks.size); assertTrue(d.subtitleTracks.isNotEmpty())
        val noAc3 = a.decide(id, DecisionRequest(ClientProfile(listOf("mp4"), listOf("h264"), listOf("aac"), 1080)))
        assertNotEquals("direct_play", noAc3.strategy, "a client that cannot take MKV/AC-3 is converted by the Home, not by the app")
    }
}
