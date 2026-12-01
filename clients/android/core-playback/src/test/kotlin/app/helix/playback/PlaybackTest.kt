package app.helix.playback

import app.helix.data.*
import app.helix.network.HelixHttp
import kotlinx.coroutines.*
import okhttp3.mockwebserver.*
import kotlin.test.*

class FakeEngine : PlayerEngine {
    override var listener: ((EngineEvent) -> Unit)? = null
    /** Like ExoPlayer: when set, any access from another thread fails. */
    @Volatile var owner: Thread? = null
    private fun checkThread() { owner?.let { check(Thread.currentThread() === it) { "Player is accessed on the wrong thread" } } }
    override var positionMs = 0L
        get() { checkThread(); return field }
    override var durationMs = 8_000L
        get() { checkThread(); return field }
    val prepared = mutableListOf<Pair<String, Long>>(); var played = 0; var released = false; var audio: Int? = null; var subtitle: String? = null
    override fun prepare(url: String, startMs: Long, subtitleUrl: String?, subtitleForced: Boolean) { prepared += url to startMs; positionMs = startMs }
    override fun play() { played++ }
    override fun pause() { checkThread() }
    override fun seekTo(ms: Long) { positionMs = ms }
    override fun selectAudio(index: Int) { audio = index }
    override fun selectSubtitle(url: String?) { subtitle = url }
    override fun release() { released = true }
    fun emit(e: EngineEvent) = listener?.invoke(e)
    fun startPlaying(at: Long) { positionMs = at; emit(EngineEvent.Ready); emit(EngineEvent.IsPlaying(true, at)) }
}

class HomeStub : Dispatcher() {
    @Volatile var seekMode = "native"; @Volatile var strategy = "direct_play"; @Volatile var startSeconds = 0.0; @Volatile var conflict = false; @Volatile var revision = 3; @Volatile var failover = """{"action":"none","reason":"","alternatives":[]}"""
    val saves = java.util.concurrent.CopyOnWriteArrayList<String>(); val decisions = java.util.concurrent.CopyOnWriteArrayList<String>()
    override fun dispatch(request: RecordedRequest): MockResponse {
        val path = request.path!!.substringBefore('?')
        fun ok(d: String) = MockResponse().setBody("""{"ok":true,"data":$d}""")
        return when {
            path.endsWith("/playback-decision") -> { decisions += request.body.readUtf8(); ok("""{"local":true,"fileId":"f","strategy":"$strategy","explanation":"x","streamUrl":"http://other-host.example/api/v1/media-files/f/stream?token=T${decisions.size}","seekMode":"$seekMode","startSeconds":$startSeconds,"durationSeconds":8.0,"audioTracks":[],"subtitleTracks":[]}""") }
            path.startsWith("/api/v1/watchstate/") && request.method == "GET" -> ok(if (revision > 0) """{"position_seconds":0,"revision":$revision}""" else "null")
            path.startsWith("/api/v1/watchstate/") -> { saves += request.body.readUtf8()
                if (conflict) MockResponse().setResponseCode(409).setBody("""{"ok":false,"error":"Progress changed on another device","code":"progress_conflict","current":{"position_seconds":4.5,"duration_seconds":8.0,"completed":false,"revision":9}}""")
                else ok("""{"position_seconds":1,"revision":${++revision}}""") }
            path.endsWith("/failover") -> ok(failover)
            else -> MockResponse().setResponseCode(404).setBody("""{"ok":false,"error":"nf"}""")
        }
    }
}

@OptIn(ExperimentalCoroutinesApi::class)
class PlaybackTest {
    private lateinit var server: MockWebServer; private lateinit var home: HomeStub; private lateinit var engine: FakeEngine
    private lateinit var scope: CoroutineScope
    @BeforeTest fun up() { home = HomeStub(); server = MockWebServer().apply { dispatcher = home; start() }; engine = FakeEngine(); scope = CoroutineScope(Dispatchers.Default + SupervisorJob()) }
    @AfterTest fun down() { scope.cancel(); server.shutdown() }
    private val profile = { ClientProfile(listOf("mp4"), listOf("h264"), listOf("aac"), 1080) }
    private fun controller(cfg: PlaybackConfig = PlaybackConfig(progressIntervalMs = 40)) = PlaybackController(HelixApi(HelixHttp(server.url("/"))), engine, profile, scope, cfg)
    private suspend fun settle() = delay(150)

    /** The app's teardown: detach on the player thread, then save on an I/O thread. */
    @Test fun leavingSavesOffThePlayerThreadWithoutTouchingTheEngine() = runBlocking {
        val c = controller(PlaybackConfig(progressIntervalMs = 60_000)); c.start("m1"); engine.startPlaying(2_000)
        engine.owner = Thread.currentThread()
        val persist = c.detach()
        withContext(Dispatchers.IO) { persist() }
        assertTrue("\"position_seconds\":2.0" in home.saves.last(), home.saves.toString())
    }

    @Test fun skipsWhilePausedMoveTheShownPositionButNotTheConfirmedOne() = runBlocking {
        val c = controller(PlaybackConfig(progressIntervalMs = 60_000)); c.start("m1"); engine.startPlaying(2_000)
        engine.emit(EngineEvent.IsPlaying(false, 2_000))
        c.seekTo(c.currentPositionMs() + 3_000); assertEquals(5_000L, c.currentPositionMs())
        c.seekTo(c.currentPositionMs() + 1_000); assertEquals(6_000L, c.currentPositionMs())
        assertEquals(2.0, c.lastConfirmedSeconds)
    }

    @Test fun choosingAudioOnAConvertedStreamAsksTheHomeForThatTrack() = runBlocking {
        home.strategy = "remux"; val c = controller(PlaybackConfig(progressIntervalMs = 60_000)); c.start("m1"); engine.startPlaying(2_000)
        c.selectAudio(1); settle()
        assertEquals(2, home.decisions.size); assertTrue("\"audioTrack\":1" in home.decisions.last(), home.decisions.last())
        assertEquals(2_000L, engine.prepared.last().second)
        assertNull(engine.audio)
    }

    @Test fun choosingAudioOnADirectFileSwitchesInThePlayer() = runBlocking {
        val c = controller(PlaybackConfig(progressIntervalMs = 60_000)); c.start("m1"); engine.startPlaying(2_000)
        c.selectAudio(1); settle()
        assertEquals(1, home.decisions.size); assertEquals(1, engine.audio)
    }

    @Test fun subtitlesAreShiftedByARestartedStreamsOffset() = runBlocking {
        home.seekMode = "restart"; home.startSeconds = 3.0
        val c = controller(); c.start("m1")
        c.selectSubtitle("http://h/s/2?token=T", "2")
        assertEquals("http://h/s/2?token=T&offset=3.0", engine.subtitle)
    }

    @Test fun subtitlesAreUntouchedWhenTheTimelineIsTheTitles() = runBlocking {
        home.startSeconds = 3.0; val c = controller(); c.start("m1")
        c.selectSubtitle("http://h/s/2?token=T", "2")
        assertEquals("http://h/s/2?token=T", engine.subtitle)
    }

    @Test fun streamUrlsAreRebasedOnTheHomeAddress() = runBlocking {
        controller().start("m1")
        val (url, _) = engine.prepared.single(); assertTrue(url.startsWith(server.url("/").toString().trimEnd('/')), url); assertFalse("other-host" in url)
    }
    @Test fun startsAtTheHomesResumePoint() = runBlocking {
        home.startSeconds = 3.0; controller().start("m1"); assertEquals(3_000L, engine.prepared.single().second)
    }
    @Test fun unsupportedMediaFailsCleanlyAndNeverStartsThePlayer() = runBlocking {
        home.strategy = "unsupported"; val c = controller(); c.start("m1")
        val s = c.state.value as PlaybackState.Failed; assertEquals("unsupported", s.reason); assertTrue(engine.prepared.isEmpty())
    }
    @Test fun neverStartedMeansNoProgressIsWritten() = runBlocking {
        val c = controller(); c.start("m1"); engine.emit(EngineEvent.Buffering); c.stop(); settle()
        assertTrue(home.saves.isEmpty(), "saved ${home.saves}")
    }
    @Test fun progressIsSavedPeriodicallyWhilePlayingAndOnStopFromTheConfirmedPosition() = runBlocking {
        val c = controller(); c.start("m1"); engine.startPlaying(2_000); engine.positionMs = 4_000; delay(200)
        assertTrue(home.saves.any { "\"position_seconds\":4.0" in it })
        engine.emit(EngineEvent.IsPlaying(false, 5_000)); engine.positionMs = 6_500   // optimistic seek target after pause
        c.stop(); assertTrue(home.saves.last().contains("\"position_seconds\":5.0"), home.saves.last())
    }
    @Test fun endingMarksCompleted() = runBlocking {
        val c = controller(); c.start("m1"); engine.startPlaying(0); engine.emit(EngineEvent.Ended); settle()
        assertTrue(home.saves.last().contains("\"completed\":true")); assertEquals(PlaybackState.Ended, c.state.value)
    }
    @Test fun recoverableErrorRefreshesTheDecisionAtTheConfirmedPositionAndResumes() = runBlocking {
        val c = controller(); c.start("m1"); engine.startPlaying(3_000)
        home.startSeconds = 3.0; engine.emit(EngineEvent.Error(true, "network")); settle()
        assertEquals(2, engine.prepared.size); assertEquals(3_000L, engine.prepared.last().second)
        assertTrue("startSeconds\":3.0" in home.decisions.last(), home.decisions.last()); assertNotEquals(engine.prepared[0].first, engine.prepared[1].first)
    }
    @Test fun recoveriesAreBoundedThenTheHomeIsAskedForAnotherCopy() = runBlocking {
        home.failover = """{"action":"offer","reason":"x","alternatives":[{"mediaItemId":"alt","home":"Cabin","local":false,"equivalence":"verified","resumeAt":3.0,"resumeVerified":true}]}"""
        val c = controller(PlaybackConfig(maxRecoveries = 2)); c.start("m1"); engine.startPlaying(3_000)
        repeat(3) { engine.emit(EngineEvent.Error(true, "x")); settle() }
        assertEquals(3, engine.prepared.size, "initial + 2 bounded recoveries")
        val offer = c.state.value as PlaybackState.SwitchOffer; assertEquals("alt", offer.plan.alternatives.single().mediaItemId); assertEquals(3.0, offer.resumeAtSeconds)
    }
    @Test fun noAlternativesIsAFriendlyFailure() = runBlocking {
        val c = controller(PlaybackConfig(maxRecoveries = 0)); c.start("m1"); engine.startPlaying(1_000)
        engine.emit(EngineEvent.Error(true, "x")); settle()
        val f = c.state.value as PlaybackState.Failed; assertTrue(f.canRetry)
    }
    @Test fun unrecoverableErrorIsUnsupportedAndDoesNotLoop() = runBlocking {
        val c = controller(); c.start("m1"); engine.startPlaying(1_000); engine.emit(EngineEvent.Error(false, "decoder")); settle()
        assertEquals("unsupported", (c.state.value as PlaybackState.Failed).reason); assertEquals(1, engine.prepared.size)
    }
    @Test fun switchingResumesTheOtherCopyAtTheOfferedPosition() = runBlocking {
        val c = controller(); c.start("m1"); engine.startPlaying(3_000)
        home.startSeconds = 3.0
        c.switchTo(FailoverAlternative("alt", "Cabin", false, "ok", "verified", 1080, 3.0, true))
        assertEquals("alt", c.currentItemId); assertEquals(3_000L, engine.prepared.last().second)
    }
    @Test fun convertedStreamsReportPositionsRelativeToTheirOffset() = runBlocking {
        home.strategy = "transcode"; home.seekMode = "restart"; home.startSeconds = 4.0
        val c = controller(); c.start("m1", resumeFromSeconds = 4.0)
        assertEquals(0L, engine.prepared.single().second, "the Home already began the stream at the offset")
        engine.emit(EngineEvent.IsPlaying(true, 1_500)); engine.positionMs = 1_500
        c.stop(); assertTrue(home.saves.last().contains("\"position_seconds\":5.5"), home.saves.last())
    }
    @Test fun seekingAConvertedStreamAsksTheHomeToRestartItThere() = runBlocking {
        home.strategy = "transcode"; home.seekMode = "restart"; home.startSeconds = 0.0
        val c = controller(); c.start("m1", resumeFromSeconds = 0.0); engine.startPlaying(0)
        home.startSeconds = 6.0; c.seekTo(6_000); settle()
        assertEquals(2, engine.prepared.size); assertTrue("startSeconds\":6.0" in home.decisions.last())
    }
    @Test fun restartAsksTheHomeToStartAtZero() = runBlocking {
        controller().start("m1", resumeFromSeconds = 0.0); assertTrue("startSeconds\":0.0" in home.decisions.single())
    }
    @Test fun savesCarryTheRevisionTheDeviceLastSaw() = runBlocking {
        val c = controller(); c.start("m1"); engine.startPlaying(0); engine.positionMs = 2_000; settle(); c.stop()
        assertTrue(home.saves.first().contains("\"base_revision\":3"), home.saves.first())
        assertTrue(home.saves.drop(1).all { it.contains("\"base_revision\":4") || it.contains("\"base_revision\":5") || it.contains("\"base_revision\":6") || it.contains("\"base_revision\":7") || it.contains("\"base_revision\":8") || it.contains("\"base_revision\":9") })
    }
    @Test fun aConflictStopsWritesAndWaitsForTheViewer() = runBlocking {
        val c = controller(); c.start("m1"); engine.startPlaying(0)
        home.conflict = true; engine.positionMs = 2_000; settle()
        val cur = c.progressConflict.value; assertNotNull(cur); assertEquals(9, cur.revision)
        val before = home.saves.size; engine.positionMs = 3_000; settle(); settle()
        assertEquals(before, home.saves.size, "no further writes while the conflict is unresolved")
    }
    @Test fun adoptingTheOtherDevicesPlaceSeeksThereAndResumesSyncingFromItsRevision() = runBlocking {
        val c = controller(); c.start("m1"); engine.startPlaying(0); home.conflict = true; engine.positionMs = 2_000; settle()
        home.conflict = false; c.adoptRemoteProgress()
        assertNull(c.progressConflict.value); assertEquals(4_500L, engine.positionMs)
        engine.positionMs = 5_000; settle(); c.stop()
        assertTrue(home.saves.any { it.contains("\"base_revision\":9") }, home.saves.toString())
    }
    @Test fun keepingMyPlaceOverwritesDeliberatelyExactlyOnce() = runBlocking {
        val c = controller(); c.start("m1"); engine.startPlaying(0); home.conflict = true; engine.positionMs = 2_000; settle()
        home.conflict = false; c.keepMyProgress()
        assertNull(c.progressConflict.value); assertTrue(home.saves.last().contains("\"force\":true"), home.saves.last())
    }
}

class CapabilityProfileTest {
    @Test fun mapsOnlyDecodersThatExist() {
        val p = CapabilityProfile.build(listOf("video/avc", "video/hevc", "audio/mp4a-latm", "audio/eac3", "audio/unknown"), 2160, displayIsHdr = false)
        assertEquals(listOf("h264", "hevc"), p.videoCodecs); assertEquals(listOf("aac", "eac3"), p.audioCodecs); assertFalse(p.hdr)
    }
    @Test fun noDecodersMeansNoCodecsClaimed() { val p = CapabilityProfile.build(emptyList(), null, false); assertTrue(p.videoCodecs.isEmpty() && p.audioCodecs.isEmpty()) }
}
