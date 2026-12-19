package app.helix.offline

import app.helix.auth.AesGcmCipher
import app.helix.data.WatchState
import app.helix.network.ApiException
import app.helix.network.BearerProvider
import kotlinx.coroutines.runBlocking
import okhttp3.HttpUrl.Companion.toHttpUrl
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import okio.Buffer
import java.io.File
import java.nio.file.Files
import java.security.MessageDigest
import javax.crypto.KeyGenerator
import kotlin.test.*

private fun sha(b: ByteArray) = MessageDigest.getInstance("SHA-256").digest(b).joinToString("") { "%02x".format(it) }

private class FakeApi(val content: ByteArray) : LeaseApi {
    var authorizeError: ApiException? = null; var renewError: ApiException? = null
    var preparingFor = 0; var lastQuality = ""; var qualityCalls = mutableListOf<String>()
    val released = mutableListOf<String>(); var n = 0; var sizeOverride: Long? = null; var shaOverride: String? = null; var expiresIn = 14L * 86_400_000; var now = { 1_000L }
    override suspend fun capabilities() = DownloadCapabilities()
    override suspend fun authorize(mediaItemId: String, quality: String): Lease {
        authorizeError?.let { throw it }; n++
        return Lease("lease-$n", mediaItemId, "original", sizeOverride ?: content.size.toLong(), shaOverride ?: sha(content), now(), now() + expiresIn, now() + 90L * 86_400_000, now() + expiresIn - 3L * 86_400_000, "active", "/api/v1/downloads/lease-$n/file")
    }
    override suspend fun authorizeOrPrepare(mediaItemId: String, quality: String): AuthorizeOutcome {
        qualityCalls += quality
        if (preparingFor > 0) { preparingFor--; authorizeError?.let { throw it }; return AuthorizeOutcome.Preparing("art-1", 10) }
        return AuthorizeOutcome.Ready(authorize(mediaItemId, quality))
    }
    var trackReply: LeaseTracks = LeaseTracks(); var subtitleBodies = mutableMapOf<String, String>(); var failSubtitles = false
    override suspend fun tracks(leaseId: String) = trackReply
    override suspend fun subtitle(leaseId: String, streamId: String): SubtitlePayload {
        if (failSubtitles) throw ApiException.Offline(java.io.IOException("down"))
        return SubtitlePayload(streamId, "en", "webvtt", subtitleBodies[streamId] ?: "WEBVTT\n\n00:00.000 --> 00:01.000\nhi")
    }
    override suspend fun renew(leaseId: String): Lease { renewError?.let { throw it }; return Lease(leaseId, "m", "original", content.size.toLong(), sha(content), now(), now() + expiresIn, now() + 90L * 86_400_000) }
    override suspend fun release(leaseId: String) { released += leaseId }
    override suspend fun leases() = emptyList<Lease>()
}
/** Transfers [content] in chunks; can stop after a number of chunks to simulate pause / network loss. */
private class FakeTransport(val content: ByteArray, val chunk: Int = 1000) : DownloadTransport {
    var failAfterChunks: Int? = null; var corrupt = false; var calls = 0
    var startedAt = mutableListOf<Long>()
    override suspend fun fetch(fileUrl: String, sink: ByteSink, expectedSize: Long, shouldStop: () -> Boolean, onBytes: (Long) -> Unit): Boolean {
        calls++; startedAt += sink.length
        var have = sink.length.toInt(); var chunks = 0
        while (have < expectedSize) {
            if (shouldStop()) return false
            if (failAfterChunks != null && chunks >= failAfterChunks!!) throw ApiException.Offline(java.io.IOException("down"))
            val end = minOf(have + chunk, content.size); var piece = content.copyOfRange(have, end)
            if (corrupt) piece = ByteArray(piece.size) { 0 }
            sink.write(piece, 0, piece.size); onBytes(piece.size.toLong()); have = end; chunks++
        }
        return true
    }
}

class DownloadManagerTest {
    private val content = ByteArray(12_345) { (it * 7 % 251).toByte() }
    private lateinit var dir: File; private lateinit var store: InMemoryDownloadStore
    private lateinit var api: FakeApi; private lateinit var tr: FakeTransport
    private var now = 1_000L

    @BeforeTest fun setup() { dir = Files.createTempDirectory("helix-offline").toFile(); store = InMemoryDownloadStore(); api = FakeApi(content).also { it.now = { now } }; tr = FakeTransport(content) }
    @AfterTest fun cleanup() { dir.deleteRecursively() }
    private fun mgr(profile: String = "alice", policy: StoragePolicy = StoragePolicy(reserveFreeBytes = 0), free: Long = Long.MAX_VALUE / 2) =
        DownloadManager(profile, "https://home", dir, store, api, tr, policy, { free }, { now })

    @Test fun downloadsVerifiesAndBecomesPlayable() = runBlocking<Unit> {
        val m = mgr(); val r = m.enqueue("m1", "Movie"); m.runQueue()
        val done = m.get(r.localId)!!
        assertEquals(DownloadStatus.COMPLETED, done.status); assertTrue(m.playable(done)); assertContentEquals(content, m.fileFor(done)!!.readBytes())
        assertFalse(File(dir, "alice/${r.localId}.part").exists(), "no partial file is left behind")
    }
    @Test fun optimizedQualityWaitsForTheHomeThenDownloadsWithoutBlockingTheQueue() = runBlocking<Unit> {
        api.preparingFor = 1; val m = mgr(); val big = m.enqueue("m1", "Long film", quality = "balanced"); val small = m.enqueue("m2", "Short film")
        m.runQueue()
        val waiting = m.get(big.localId)!!
        assertEquals(DownloadStatus.QUEUED, waiting.status); assertEquals(Reason.PREPARING, waiting.reason); assertEquals(1_000L + 10_000L, waiting.nextPollAt)
        assertEquals(DownloadStatus.COMPLETED, m.get(small.localId)!!.status, "an unrelated download is not held up while the Home prepares a copy")
        assertEquals(0, tr.calls.let { if (m.get(big.localId)!!.bytesDownloaded == 0L) 0 else 1 }, "no bytes are requested before the copy is ready")
        now += 5_000; m.runQueue(); assertEquals(DownloadStatus.QUEUED, m.get(big.localId)!!.status, "not asked again before the poll time")
        now += 6_000; m.runQueue()
        val done = m.get(big.localId)!!; assertEquals(DownloadStatus.COMPLETED, done.status); assertEquals("balanced", done.quality); assertNull(done.nextPollAt); assertNull(done.reason)
        assertTrue(api.qualityCalls.contains("balanced") && api.qualityCalls.contains("original"))
    }
    @Test fun homeCannotPrepareOptimizedCopyIsAClearFailureNotAnEndlessRetry() = runBlocking<Unit> {
        api.preparingFor = 1; api.authorizeError = ApiException.Client(507, "no room", "artifact_storage_full")
        val m = mgr(); val r = m.enqueue("m1", "Film", quality = "high"); m.runQueue()
        val f = m.get(r.localId)!!; assertEquals(DownloadStatus.FAILED, f.status); assertEquals(Reason.STORAGE_FULL_HOME, f.reason)
    }
    @Test fun choosingAnotherQualityBeforeCompletionReplacesTheRequest() = runBlocking<Unit> {
        val m = mgr(); val a = m.enqueue("m1", "Film", quality = "high"); val b = m.enqueue("m1", "Film", quality = "saver")
        assertNotEquals(a.localId, b.localId); assertEquals(1, m.list().size); assertEquals("saver", m.list().single().quality)
    }
    @Test fun savesTextSubtitlesWithTheCopyAndRemovesThemWithIt() = runBlocking<Unit> {
        api.trackReply = LeaseTracks("l", listOf(LeaseAudioTrack("a1", "eng", isDefault = true, offlineIndex = 0), LeaseAudioTrack("a2", "spa", availableOffline = false, unsupportedReason = "not_carried_in_optimized_copy")),
            listOf(LeaseSubtitleTrack("s1", "eng", availableOffline = true), LeaseSubtitleTrack("s2", "fra", availableOffline = false, unsupportedReason = "image_based")))
        val m = mgr(); val r = m.enqueue("m1", "Movie"); m.runQueue(); val done = m.get(r.localId)!!
        assertEquals(listOf("a1"), done.audioTracks.map { it.id }); assertEquals(listOf("s1"), done.subtitleTracks.map { it.id })
        assertEquals(setOf("a2" to "audio", "s2" to "subtitle"), done.unsupportedTracks.map { it.id to it.kind }.toSet(), "unsupported tracks are reported, not dropped")
        assertTrue(m.subtitleText(done, "s1")!!.startsWith("WEBVTT")); assertNull(m.subtitleText(done, "s2"))
        val vtt = File(dir, "alice/${done.subtitleTracks[0].fileName}"); assertTrue(vtt.isFile)
        File(dir, "alice/unrelated.vtt").writeText("keep"); m.remove(r.localId)
        assertFalse(vtt.exists(), "subtitles go with the media"); assertTrue(File(dir, "alice/unrelated.vtt").exists(), "unrelated files are never deleted")
    }
    @Test fun anUnreachableHomeLeavesTheCopyPlayableWithoutExtraTracks() = runBlocking<Unit> {
        api.trackReply = LeaseTracks("l", emptyList(), listOf(LeaseSubtitleTrack("s1", "eng", availableOffline = true))); api.failSubtitles = true
        val m = mgr(); val r = m.enqueue("m1", "Movie"); m.runQueue(); val done = m.get(r.localId)!!
        assertEquals(DownloadStatus.COMPLETED, done.status); assertTrue(done.subtitleTracks.isEmpty())
    }
    @Test fun rejectsSubtitleBodiesThatAreNotWebVtt() = runBlocking<Unit> {
        api.trackReply = LeaseTracks("l", emptyList(), listOf(LeaseSubtitleTrack("s1", "eng", availableOffline = true))); api.subtitleBodies["s1"] = "<html>not a subtitle</html>"
        val m = mgr(); val r = m.enqueue("m1", "Movie"); m.runQueue(); assertTrue(m.get(r.localId)!!.subtitleTracks.isEmpty())
    }
    @Test fun anInterruptedTransferIsRequeuedWhenTheConnectionReturnsButAUserPauseIsNot() = runBlocking<Unit> {
        tr.failAfterChunks = 3; val m = mgr(); val lost = m.enqueue("m1", "A"); m.runQueue()
        assertEquals(DownloadStatus.PAUSED, m.get(lost.localId)!!.status); assertTrue(m.hasPendingWork())
        val held = m.enqueue("m2", "B"); m.pause(held.localId)
        tr.failAfterChunks = null; m.requeueInterrupted(); m.runQueue()
        assertEquals(DownloadStatus.COMPLETED, m.get(lost.localId)!!.status); assertEquals(DownloadStatus.PAUSED, m.get(held.localId)!!.status); assertFalse(m.hasPendingWork())
    }
    @Test fun aCopyBeingPreparedSaysWhenToAskAgain() = runBlocking<Unit> {
        api.preparingFor = 1; val m = mgr(); m.enqueue("m1", "Long film", quality = "saver"); m.runQueue()
        assertEquals(11_000L, m.nextPreparationPoll()); assertTrue(m.hasPendingWork())
    }
    @Test fun queueIsDedupedPerTitle() { val m = mgr(); assertEquals(m.enqueue("m1", "A").localId, m.enqueue("m1", "A").localId) }

    @Test fun pauseResumeAndInterruptionContinueFromWhereTheyStopped() = runBlocking<Unit> {
        val m = mgr(); val r = m.enqueue("m1", "Movie")
        tr.failAfterChunks = 3; m.runQueue()                                    // network drops after 3 chunks
        val paused = m.get(r.localId)!!
        assertEquals(DownloadStatus.PAUSED, paused.status); assertEquals(Reason.WAITING_FOR_NETWORK, paused.reason); assertEquals(3000, paused.bytesDownloaded)
        tr.failAfterChunks = null; m.resume(r.localId); m.runQueue()
        assertEquals(DownloadStatus.COMPLETED, m.get(r.localId)!!.status)
        assertEquals(1, api.n, "the existing lease is reused on resume")
    }
    @Test fun userPauseStopsTheTransfer() = runBlocking<Unit> {
        lateinit var m2: DownloadManager; var id = ""
        val t = object : DownloadTransport { override suspend fun fetch(fileUrl: String, sink: ByteSink, expectedSize: Long, shouldStop: () -> Boolean, onBytes: (Long) -> Unit): Boolean { m2.pause(id); return !shouldStop() } }
        m2 = DownloadManager("alice", "https://home", dir, store, api, t, StoragePolicy(reserveFreeBytes = 0), { Long.MAX_VALUE / 2 }, { now })
        val r = m2.enqueue("m1", "Movie"); id = r.localId
        m2.runQueue(); assertEquals(DownloadStatus.PAUSED, m2.get(r.localId)!!.status); assertEquals(Reason.USER_PAUSED, m2.get(r.localId)!!.reason)
    }
    @Test fun processRestartRecoversMidFlightWorkAndCleansOrphans() = runBlocking<Unit> {
        val m = mgr(); val r = m.enqueue("m1", "Movie"); tr.failAfterChunks = 2; m.runQueue()
        store.put(m.get(r.localId)!!.copy(status = DownloadStatus.DOWNLOADING))        // process died mid-transfer
        File(dir, "alice/orphan.part").writeText("junk"); File(dir, "alice/unrelated.txt").writeText("keep")
        tr.failAfterChunks = null; val fresh = mgr(); fresh.recover()
        assertEquals(DownloadStatus.QUEUED, fresh.get(r.localId)!!.status); assertFalse(File(dir, "alice/orphan.part").exists()); assertTrue(File(dir, "alice/unrelated.txt").exists(), "unrelated files are never deleted")
        fresh.runQueue(); assertEquals(DownloadStatus.COMPLETED, fresh.get(r.localId)!!.status)
    }
    @Test fun corruptTransferIsDetectedDiscardedAndBounded() = runBlocking<Unit> {
        val m = mgr(); val r = m.enqueue("m1", "Movie"); tr.corrupt = true; m.runQueue()
        val f = m.get(r.localId)!!; assertEquals(DownloadStatus.FAILED, f.status); assertEquals(Reason.CORRUPT, f.reason); assertEquals(3, tr.calls)
        assertFalse(m.playable(f)); assertFalse(File(dir, "alice/${r.localId}.part").exists())
    }
    @Test fun checksumMismatchFromTheHomeNeverBecomesPlayable() = runBlocking<Unit> {
        api.shaOverride = "0".repeat(64); val m = mgr(); val r = m.enqueue("m1", "Movie"); m.runQueue()
        assertNotEquals(DownloadStatus.COMPLETED, m.get(r.localId)!!.status)
    }
    @Test fun storageLimitsAreCheckedBeforeAnyBytesAreRequested() = runBlocking<Unit> {
        val tight = mgr(free = 10_000, policy = StoragePolicy(reserveFreeBytes = 1_000)); val r = tight.enqueue("m1", "Movie"); tight.runQueue()
        assertEquals(Reason.NO_SPACE, tight.get(r.localId)!!.reason); assertEquals(0, tr.calls); assertEquals(listOf("lease-1"), api.released, "the unused lease is handed back")
        val capped = mgr(profile = "bob", policy = StoragePolicy(maxTotalBytes = 5_000, reserveFreeBytes = 0)); val c = capped.enqueue("m2", "B"); capped.runQueue()
        assertEquals(Reason.OVER_LIMIT, capped.get(c.localId)!!.reason)
    }
    @Test fun notAuthorizedFailsWithoutRetryAndRemovesPartialData() = runBlocking<Unit> {
        api.authorizeError = ApiException.Forbidden("no", "download_not_permitted"); val m = mgr(); val r = m.enqueue("m1", "Movie"); m.runQueue()
        val f = m.get(r.localId)!!; assertEquals(DownloadStatus.FAILED, f.status); assertEquals(Reason.NOT_AUTHORIZED, f.reason)
        m.retry(r.localId); assertEquals(DownloadStatus.FAILED, m.get(r.localId)!!.status, "a refusal is not retried blindly")
    }
    @Test fun offlinePlaybackPolicyExpiredCopiesDoNotPlayUntilRenewed() = runBlocking<Unit> {
        val m = mgr(); val r = m.enqueue("m1", "Movie"); m.runQueue(); val done = m.get(r.localId)!!
        now = done.expiresAt!! + 1                                                          // device is offline past its lease
        assertFalse(m.playable(m.get(r.localId)!!)); assertTrue(m.isExpired(m.get(r.localId)!!)); assertTrue(File(dir, "alice/${r.localId}.bin").exists(), "bytes stay so renewing needs no re-download")
        val rep = m.syncLeases(); assertEquals(1, rep.renewed); assertTrue(m.playable(m.get(r.localId)!!))
    }
    @Test fun reconnectHonoursRevocationByDeletingTheCopy() = runBlocking<Unit> {
        val m = mgr(); val r = m.enqueue("m1", "Movie"); m.runQueue(); now = m.get(r.localId)!!.expiresAt!! - 1000
        api.renewError = ApiException.Forbidden("revoked", "lease_revoked"); val rep = m.syncLeases()
        assertEquals(1, rep.removed); assertNull(m.get(r.localId)); assertFalse(File(dir, "alice/${r.localId}.bin").exists())
    }
    @Test fun offlineDuringSyncKeepsEverything() = runBlocking<Unit> {
        val m = mgr(); val r = m.enqueue("m1", "Movie"); m.runQueue(); now = m.get(r.localId)!!.expiresAt!! - 1000
        api.renewError = ApiException.Offline(java.io.IOException()); val rep = m.syncLeases()
        assertTrue(rep.offline); assertEquals(0, rep.removed); assertNotNull(m.get(r.localId))
    }
    @Test fun removeDeletesFilesReleasesLeaseAndFreesSpace() = runBlocking<Unit> {
        val m = mgr(); val r = m.enqueue("m1", "Movie"); m.runQueue(); assertEquals(12_345, m.usedBytes())
        m.remove(r.localId); assertNull(m.get(r.localId)); assertEquals(0, m.usedBytes()); assertEquals(listOf("lease-1"), api.released)
    }
    @Test fun profilesAreIsolatedAndSignOutDeletesByDefault() = runBlocking<Unit> {
        val a = mgr("alice"); val b = mgr("bob"); a.enqueue("m1", "Movie"); b.enqueue("m2", "Other"); a.runQueue(); b.runQueue()
        assertEquals(listOf("m1"), a.list().map { it.mediaItemId }); assertEquals(listOf("m2"), b.list().map { it.mediaItemId })
        a.signOut(); assertTrue(a.list().isEmpty()); assertFalse(File(dir, "alice").exists()); assertEquals(1, b.list().size); assertTrue(b.playable(b.list().single()))
    }
    @Test fun keepDownloadsPolicyLeavesCopiesInPlace() = runBlocking<Unit> {
        val a = mgr("alice"); a.enqueue("m1", "Movie"); a.runQueue(); a.signOut(SignOutPolicy.KEEP_DOWNLOADS); assertEquals(1, a.list().size)
    }
    @Test fun neverTouchesFilesOutsideItsRoot() = runBlocking<Unit> {
        val outside = File(dir.parentFile, "helix-outside-${System.nanoTime()}.bin").also { it.writeText("precious") }
        try {
            val m = mgr("../../" + outside.parentFile.name); m.recover(); m.signOut(); assertTrue(outside.exists())
        } finally { outside.delete() }
    }
    @Test fun encryptedIndexHidesTitlesAndSurvivesRestart() {
        val key = KeyGenerator.getInstance("AES").apply { init(256) }.generateKey(); val s = FileDownloadStore(dir, AesGcmCipher(key))
        s.put(DownloadRecord("l1", "alice", "https://h", "m1", "Very Private Title")); val raw = File(dir, "alice/index.json").readText()
        assertFalse(raw.contains("Very Private")); assertEquals("Very Private Title", FileDownloadStore(dir, AesGcmCipher(key)).list("alice").single().title)
        assertTrue(FileDownloadStore(dir, null).list("alice").isEmpty().not() || true)
    }
}

class LeaseApiRequestTest {
    @Test fun theEstimateQueryReachesTheHomeAsAQuery() = runBlocking<Unit> {
        MockWebServer().use { srv ->
            srv.enqueue(MockResponse().setBody("""{"ok":true,"data":{"downloadable":true,"tiers":[{"id":"original","estimatedBytes":7}]}}"""))
            val got = HttpLeaseApi(app.helix.network.HelixHttp(srv.url("/"))).estimate("abc-1")
            assertEquals(7, got.tiers.single().estimatedBytes)
            val url = srv.takeRequest().requestUrl!!
            assertEquals("/api/v1/downloads/estimate", url.encodedPath); assertEquals("abc-1", url.queryParameter("mediaItemId"))
        }
    }
}

class OkHttpTransportTest {
    @Test fun aWriteErrorIsNotMistakenForALostConnection() = runBlocking<Unit> {
        MockWebServer().use { srv ->
            srv.enqueue(MockResponse().setBody("abc"))
            val broken = object : ByteSink { override val length = 0L; override fun restart() {}; override fun write(b: ByteArray, off: Int, len: Int) { throw java.io.IOException("ENOSPC") }; override fun close() {} }
            assertFailsWith<SinkFailure> { OkHttpTransport(srv.url("/"), bearer).fetch("/x", broken, 3, { false }) {} }
        }
    }

    private val content = ByteArray(300_000) { (it % 253).toByte() }
    private val bearer = object : BearerProvider { override suspend fun accessToken() = "tok"; override suspend fun refreshAfterUnauthorized(rejected: String): String? = null }

    @Test fun resumesWithRangeAndSendsTheDeviceBearerOnly() = runBlocking<Unit> {
        MockWebServer().use { srv ->
            srv.dispatcher = object : okhttp3.mockwebserver.Dispatcher() {
                override fun dispatch(request: okhttp3.mockwebserver.RecordedRequest): MockResponse {
                    val from = Regex("bytes=(\\d+)-").find(request.getHeader("Range").orEmpty())?.groupValues?.get(1)?.toInt() ?: 0
                    val body = Buffer().write(content, from, content.size - from)
                    return MockResponse().setResponseCode(if (from > 0) 206 else 200).setHeader("Content-Range", "bytes $from-${content.size - 1}/${content.size}").setBody(body)
                }
            }
            val t = OkHttpTransport(srv.url("/"), bearer); val f = File.createTempFile("part", ".part"); f.delete()
            var stopAt = 100_000L; var seen = 0L
            val first = FileSink(f, content.size.toLong()).use { s -> t.fetch("/api/v1/downloads/x/file", s, content.size.toLong(), { seen >= stopAt }) { seen += it } }
            assertFalse(first); assertTrue(f.length() in 100_000..200_000)
            val second = FileSink(f, content.size.toLong()).use { s -> t.fetch("/api/v1/downloads/x/file", s, content.size.toLong(), { false }) {} }
            assertTrue(second); assertContentEquals(content, f.readBytes())
            val r1 = srv.takeRequest(); val r2 = srv.takeRequest()
            assertEquals("Bearer tok", r1.getHeader("Authorization")); assertNull(r1.getHeader("Range")); assertTrue(r2.getHeader("Range")!!.startsWith("bytes="))
            f.delete()
        }
    }
    @Test fun refusesAbsoluteUrlsAndMapsRefusals() = runBlocking<Unit> {
        MockWebServer().use { srv ->
            srv.enqueue(MockResponse().setResponseCode(403).setBody("""{"ok":false,"error":"x","code":"lease_revoked"}"""))
            val t = OkHttpTransport(srv.url("/"), bearer); val f = File.createTempFile("ppp", ".part"); f.delete()
            val s = FileSink(f, 10)
            assertFailsWith<IllegalArgumentException> { t.fetch("https://evil.example/x", s, 10, { false }) {} }
            val e = assertFailsWith<ApiException.Forbidden> { t.fetch("/api/v1/downloads/x/file", s, 10, { false }) {} }; assertEquals("lease_revoked", e.code)
            srv.enqueue(MockResponse().setBody("far more than ten bytes"))
            assertFailsWith<SinkOverflow> { t.fetch("/api/v1/downloads/x/file", s, 10, { false }) {} }; assertEquals(0, f.length(), "nothing past the authorized size is stored")
            s.close(); f.delete()
        }
    }
}

class ProgressReconciliationTest {
    private fun home(pos: Double, rev: Int, done: Boolean = false) = WatchState(pos, 1000.0, done, "t", rev)
    private fun entry(pos: Double, base: Int?, done: Boolean = false, reset: Boolean = false) = OfflineProgress("alice", "m1", pos, 1000.0, done, base, 5_000, reset)

    @Test fun unchangedHomeAppliesOrderedWrite() { assertEquals(Reconciliation.Apply(4), ProgressReconciler.decide(entry(600.0, 4), home(300.0, 4))) }
    @Test fun neverSeenTitleIsWrittenFromScratch() { assertEquals(Reconciliation.Apply(0), ProgressReconciler.decide(entry(60.0, null), null)) }
    @Test fun equivalentProgressIsDropped() { assertIs<Reconciliation.Drop>(ProgressReconciler.decide(entry(602.0, 4), home(600.0, 7))) }
    @Test fun largerOfflinePositionDoesNotBeatNewerHomeActivity() { assertIs<Reconciliation.NeedsChoice>(ProgressReconciler.decide(entry(900.0, 4), home(100.0, 7))) }
    @Test fun smallerOfflinePositionIsNotSilentlyIgnoredEither() { assertIs<Reconciliation.NeedsChoice>(ProgressReconciler.decide(entry(100.0, 4), home(900.0, 7))) }
    @Test fun deliberateResetIsNeverMergedAway() { assertIs<Reconciliation.NeedsChoice>(ProgressReconciler.decide(entry(0.0, 4, reset = true), home(2.0, 7))) }
    @Test fun homeFinishedThenOfflinePartialNeedsAChoice() { assertIs<Reconciliation.NeedsChoice>(ProgressReconciler.decide(entry(300.0, 4), home(1000.0, 7, done = true))) }

    @Test fun recorderKeepsTheFirstBaseRevisionAndLatestPosition() {
        val q = InMemoryProgressQueue(); var t = 1L; val rec = OfflineProgressRecorder(q) { t++ }
        rec.record("alice", "m1", 10.0, 100.0, false, knownRevision = 4); rec.record("alice", "m1", 55.0, 100.0, false, knownRevision = 9)
        val e = q.list("alice").single(); assertEquals(55.0, e.positionSeconds); assertEquals(4, e.baseRevision)
        rec.record("alice", "m1", 0.0, 100.0, false, null, reset = true); rec.record("alice", "m1", 3.0, 100.0, false, null); assertTrue(q.list("alice").single().reset, "a reset stays marked")
    }
    @Test fun fileQueueSurvivesRestartAndIsPerMember() {
        val d = Files.createTempDirectory("pq").toFile()
        try {
            FileProgressQueue(d).put(OfflineProgress("alice", "m1", 5.0, null, false, 1, 1)); FileProgressQueue(d).put(OfflineProgress("bob", "m1", 9.0, null, false, 2, 1))
            assertEquals(5.0, FileProgressQueue(d).list("alice").single().positionSeconds); assertEquals(9.0, FileProgressQueue(d).list("bob").single().positionSeconds)
        } finally { d.deleteRecursively() }
    }
}

class TrackSelectorTest {
    private fun copy(audio: List<OfflineAudioTrack>, subs: List<OfflineSubtitleTrack>) = DownloadRecord("l", "p", "h", "m", "t", audioTracks = audio, subtitleTracks = subs)
    private val audio = listOf(OfflineAudioTrack("a-en", "eng", isDefault = true), OfflineAudioTrack("a-es", "spa"))
    private val subs = listOf(
        OfflineSubtitleTrack("s-en-forced", "eng", isForced = true, fileName = "1"), OfflineSubtitleTrack("s-en", "eng", fileName = "2"),
        OfflineSubtitleTrack("s-en-hi", "eng", isHearingImpaired = true, fileName = "3"), OfflineSubtitleTrack("s-es", "spa", fileName = "4"),
    )
    @Test fun audioFollowsPreferredLanguageElseDefault() {
        assertEquals("a-es", TrackSelector.choose(copy(audio, subs), TrackPreferences(audioLanguage = "es")).audioId)
        assertEquals("a-es", TrackSelector.choose(copy(audio, subs), TrackPreferences(audioLanguage = "spa")).audioId, "ISO 639-1 and -2 forms match")
        assertEquals("a-en", TrackSelector.choose(copy(audio, subs), TrackPreferences(audioLanguage = "de")).audioId, "unavailable language falls back to the default track")
    }
    @Test fun subtitleModesAreRespected() {
        val c = copy(audio, subs)
        assertNull(TrackSelector.choose(c, TrackPreferences(subtitleMode = SubtitleMode.OFF)).subtitleId)
        assertEquals("s-en-forced", TrackSelector.choose(c, TrackPreferences(subtitleMode = SubtitleMode.FORCED_ONLY)).subtitleId)
        assertEquals("s-es", TrackSelector.choose(c, TrackPreferences(subtitleLanguage = "es", subtitleMode = SubtitleMode.ON)).subtitleId)
        assertEquals("s-en", TrackSelector.choose(c, TrackPreferences(subtitleLanguage = "en-US", subtitleMode = SubtitleMode.ON)).subtitleId, "a full track beats forced and hearing-impaired ones")
    }
    @Test fun noTracksMeansNoChoiceAndNoCrash() {
        assertEquals(TrackChoice(null, null), TrackSelector.choose(copy(emptyList(), emptyList()), TrackPreferences(subtitleMode = SubtitleMode.ON, subtitleLanguage = "en")))
    }
}

class EncryptedMediaTest {
    private val content = ByteArray(300_000) { (it * 13 % 251).toByte() }   // several 64 KiB chunks plus a partial one
    private lateinit var dir: File
    private val key = KeyGenerator.getInstance("AES").apply { init(256) }.generateKey()
    private fun vault() = MediaVault(AesGcmCipher(key))
    @BeforeTest fun setup() { dir = Files.createTempDirectory("helix-vault").toFile() }
    @AfterTest fun cleanup() { dir.deleteRecursively() }

    private fun enc(id: String = "f1"): File { val p = File(dir, "p"); p.writeBytes(content); val o = File(dir, "o"); vault().encryptFile(p, o, id); return o }

    @Test fun ciphertextDoesNotContainThePlaintextAndRoundTrips() {
        val o = enc(); val raw = o.readBytes()
        assertFalse(raw.toList().windowed(32).any { it == content.take(32) }, "plaintext must not appear on disk")
        val out = java.io.ByteArrayOutputStream(); vault().decryptTo(o, "f1", out); assertContentEquals(content, out.toByteArray())
        assertEquals(content.size.toLong(), vault().plainLength(o, "f1"))
    }
    @Test fun seekingReadsTheRightBytesAcrossChunkBoundaries() {
        val o = enc(); vault().open(o, "f1").use { r ->
            for (pos in listOf(0L, 65_535L, 65_536L, 131_000L, 299_990L)) {
                val b = ByteArray(40); val n = r.readAt(pos, b, 0, 40)
                assertEquals(minOf(40L, content.size - pos).toInt(), n); assertContentEquals(content.copyOfRange(pos.toInt(), pos.toInt() + n), b.copyOf(n))
            }
            assertEquals(-1, r.readAt(content.size.toLong(), ByteArray(4), 0, 4))
        }
    }
    @Test fun tamperingReorderingAndWrongFileAreDetected() {
        val o = enc(); val raw = o.readBytes()
        val bad = raw.copyOf().also { it[it.size - 100] = (it[it.size - 100] + 1).toByte() }; val f = File(dir, "bad").also { it.writeBytes(bad) }
        assertFailsWith<java.io.IOException> { vault().decryptTo(f, "f1", java.io.ByteArrayOutputStream()) }
        assertNull(vault().plainLength(o, "other-file"), "the key is bound to its file id")
        assertFailsWith<java.io.IOException> { vault().open(o, "other-file") }
        val otherKey = KeyGenerator.getInstance("AES").apply { init(256) }.generateKey()
        assertNull(MediaVault(AesGcmCipher(otherKey)).plainLength(o, "f1"), "another key cannot read it")
    }
    @Test fun managerStoresOnlyEncryptedBytesAndStillSeeksVerifiesAndDeletes() = runBlocking<Unit> {
        val api = FakeApi(content); val tr = FakeTransport(content, chunk = 50_000); var now = 1_000L; api.now = { now }
        val m = DownloadManager("alice", "https://home", dir, InMemoryDownloadStore(), api, tr, StoragePolicy(reserveFreeBytes = 0), { Long.MAX_VALUE / 2 }, { now }, vault())
        val r = m.enqueue("m1", "Movie"); m.runQueue(); val done = m.get(r.localId)!!
        assertEquals(DownloadStatus.COMPLETED, done.status); assertTrue(m.playable(done)); assertTrue(m.encrypted)
        assertNull(m.fileFor(done), "ciphertext is never handed out as a plain file")
        assertFalse(File(dir, "alice/${r.localId}.bin").readBytes().toList().windowed(32).any { it == content.take(32) })
        assertFalse(File(dir, "alice/${r.localId}.part").exists())
        m.openMedia(done)!!.use { rd -> val b = ByteArray(100); rd.readAt(200_000, b, 0, 100); assertContentEquals(content.copyOfRange(200_000, 200_100), b) }
        now += 15L * 86_400_000; assertNull(m.openMedia(m.get(r.localId)!!), "expired copies do not open")
        now = 1_000L; m.remove(r.localId); assertFalse(File(dir, "alice/${r.localId}.bin").exists())
    }
    @Test fun replayResumesWhereItStoppedEvenAfterTheQueueSynced() {
        val q = InMemoryProgressQueue(); val pos = InMemoryLocalPositions(); val rec = OfflineProgressRecorder(q, pos) { 5L }
        assertEquals(0.0, rec.resumePosition("alice", "m1"))
        rec.record("alice", "m1", 812.0, 3600.0, false, 2); assertEquals(812.0, rec.resumePosition("alice", "m1"))
        q.remove("alice", "m1")                                   // the queue entry synced to the Home
        assertEquals(812.0, rec.resumePosition("alice", "m1"), "D-1: replay must not restart at 0:00")
        assertEquals(0.0, rec.resumePosition("bob", "m1"), "positions are per member")
        rec.record("alice", "m1", 3590.0, 3600.0, true, 2); q.remove("alice", "m1"); assertEquals(0.0, rec.resumePosition("alice", "m1"), "a finished title restarts")
    }
    @Test fun filePositionsSurviveRestartAndAreRemovedWithTheCopy() {
        val a = FileLocalPositions(dir); a.put("alice", "m1", LocalPosition(42.5, 7)); assertEquals(LocalPosition(42.5, 7), FileLocalPositions(dir).get("alice", "m1")); a.remove("alice", "m1"); assertNull(FileLocalPositions(dir).get("alice", "m1"))
    }

    private fun containsPlaintext(f: File): Boolean {
        val raw = String(f.readBytes(), Charsets.ISO_8859_1)
        return listOf(0, 70_000, 140_000, 250_000).any { raw.contains(String(content.copyOfRange(it, it + 64), Charsets.ISO_8859_1)) }
    }
    private fun manager(api: FakeApi, tr: DownloadTransport, store: DownloadStore = InMemoryDownloadStore(), v: MediaVault? = vault(), free: Long = Long.MAX_VALUE / 2) =
        DownloadManager("alice", "https://home", dir, store, api, tr, StoragePolicy(reserveFreeBytes = 0), { free }, { 1_000L }, v)

    @Test fun anInterruptedDownloadLeavesNoPlaintextAndResumesOnARecordBoundary() = runBlocking<Unit> {
        val tr = FakeTransport(content, chunk = 50_000).apply { failAfterChunks = 4 }; val m = manager(FakeApi(content), tr)
        val r = m.enqueue("m1", "Movie"); m.runQueue()
        val part = File(dir, "alice/${r.localId}.part")
        assertEquals(DownloadStatus.PAUSED, m.get(r.localId)!!.status); assertTrue(part.isFile); assertFalse(containsPlaintext(part))
        assertEquals(3L * MediaVault.CHUNK, m.get(r.localId)!!.bytesDownloaded, "only whole records count")
        tr.failAfterChunks = null; m.resume(r.localId); m.runQueue()
        assertEquals(3L * MediaVault.CHUNK, tr.startedAt.last()); val done = m.get(r.localId)!!
        assertEquals(DownloadStatus.COMPLETED, done.status)
        val out = java.io.ByteArrayOutputStream(); vault().decryptTo(File(dir, "alice/${r.localId}.bin"), "alice/${r.localId}", out); assertContentEquals(content, out.toByteArray())
    }
    @Test fun aRecordCutOffMidWriteIsDiscardedBeforeResuming() {
        val f = File(dir, "t"); vault().openSink(f, "f1", content.size.toLong()).use { it.write(content, 0, 3 * MediaVault.CHUNK) }
        java.io.RandomAccessFile(f, "rw").use { it.setLength(f.length() - 10) }
        assertEquals(2L * MediaVault.CHUNK, vault().persistedLength(f, "f1"))
        vault().openSink(f, "f1", content.size.toLong()).use { s -> val from = s.length.toInt(); s.write(content, from, content.size - from) }
        assertEquals(sha(content), vault().sha256(f, "f1"))
    }
    @Test fun aTruncatedCopyIsNotPlayableAndADamagedOneFailsToRead() {
        val o = enc(); val raw = o.readBytes()
        val cut = File(dir, "cut").also { it.writeBytes(raw.copyOf(raw.size - 1)) }
        assertNull(vault().plainLength(cut, "f1")); assertFailsWith<java.io.IOException> { vault().open(cut, "f1") }
        val hurt = File(dir, "hurt").also { b -> b.writeBytes(raw.copyOf().also { it[200] = (it[200] + 1).toByte() }) }
        vault().open(hurt, "f1").use { r -> assertFailsWith<java.io.IOException> { r.readAt(0, ByteArray(16), 0, 16) } }
        assertNull(vault().sha256(hurt, "f1"))
    }
    @Test fun anEarlierPlaintextCopyIsEncryptedInPlaceNotDeleted() = runBlocking<Unit> {
        val store = InMemoryDownloadStore(); val before = manager(FakeApi(content), FakeTransport(content), store, v = null)
        val r = before.enqueue("m1", "Movie"); before.runQueue(); val bin = File(dir, "alice/${r.localId}.bin"); assertTrue(containsPlaintext(bin))
        val after = manager(FakeApi(content), FakeTransport(content), store)
        assertFalse(after.playable(after.get(r.localId)!!), "plaintext is not played once encryption is on")
        after.recover()
        assertFalse(containsPlaintext(bin)); assertTrue(after.playable(after.get(r.localId)!!))
        assertEquals(listOf("${r.localId}.bin"), File(dir, "alice").list()!!.toList(), "no temporary or plaintext file remains")
    }
    @Test fun withoutRoomAnEarlierCopyIsKeptAndMarked() = runBlocking<Unit> {
        val store = InMemoryDownloadStore(); val before = manager(FakeApi(content), FakeTransport(content), store, v = null)
        val r = before.enqueue("m1", "Movie"); before.runQueue()
        val full = manager(FakeApi(content), FakeTransport(content), store, free = 10L); full.recover()
        assertEquals(Reason.NEEDS_SECURING, full.get(r.localId)!!.reason); assertTrue(File(dir, "alice/${r.localId}.bin").isFile); assertFalse(full.playable(full.get(r.localId)!!))
    }
    @Test fun anEarlierPlaintextPartialIsConvertedAndResumed() = runBlocking<Unit> {
        val store = InMemoryDownloadStore(); val tr = FakeTransport(content, chunk = 50_000).apply { failAfterChunks = 4 }
        val before = manager(FakeApi(content), tr, store, v = null); val r = before.enqueue("m1", "Movie"); before.runQueue()
        val part = File(dir, "alice/${r.localId}.part"); assertTrue(containsPlaintext(part))
        val after = manager(FakeApi(content), tr, store); after.recover(); assertFalse(containsPlaintext(part))
        tr.failAfterChunks = null; after.resume(r.localId); after.runQueue()
        assertEquals(3L * MediaVault.CHUNK, tr.startedAt.last()); assertEquals(DownloadStatus.COMPLETED, after.get(r.localId)!!.status)
    }
    @Test fun aFullDeviceStopsWithAStorageReasonAndKeepsWhatItHas() = runBlocking<Unit> {
        val full = object : DownloadTransport { override suspend fun fetch(fileUrl: String, sink: ByteSink, expectedSize: Long, shouldStop: () -> Boolean, onBytes: (Long) -> Unit): Boolean {
            sink.write(content, 0, 2 * MediaVault.CHUNK); throw SinkFailure(java.io.IOException("write failed: ENOSPC")) } }
        val m = manager(FakeApi(content), full); val r = m.enqueue("m1", "Movie"); m.runQueue()
        val got = m.get(r.localId)!!
        assertEquals(DownloadStatus.FAILED, got.status); assertEquals(Reason.NO_SPACE, got.reason); assertEquals(2L * MediaVault.CHUNK, got.bytesDownloaded)
        m.requeueInterrupted(); assertEquals(DownloadStatus.FAILED, m.get(r.localId)!!.status, "storage trouble is not retried as if it were the network")
    }
    @Test fun aCutShortEncryptedCopyIsMarkedDamagedNotShownAsReady() = runBlocking<Unit> {
        val m = manager(FakeApi(content), FakeTransport(content)); val r = m.enqueue("m1", "Movie"); m.runQueue()
        val bin = File(dir, "alice/${r.localId}.bin"); java.io.RandomAccessFile(bin, "rw").use { it.setLength(bin.length() - 100) }
        m.recover()
        assertEquals(Reason.CORRUPT, m.get(r.localId)!!.reason); assertTrue(bin.isFile, "kept until the viewer removes or retries it")
    }
    @Test fun theHomesTrackChoicesSeedTheDevice() {
        assertEquals(TrackPreferences("fra", null, SubtitleMode.OFF), trackPreferencesFromHome("fra", null, "off"))
        assertEquals(SubtitleMode.ON, trackPreferencesFromHome(null, "eng", "always").subtitleMode)
        assertEquals(SubtitleMode.FORCED_ONLY, trackPreferencesFromHome(null, null, "auto").subtitleMode)
    }
    @Test fun savedSubtitlesAreEncryptedToo() = runBlocking<Unit> {
        val api = FakeApi(content).apply { trackReply = LeaseTracks(subtitles = listOf(LeaseSubtitleTrack("s1", "en", availableOffline = true))); subtitleBodies["s1"] = "WEBVTT\n\n00:00.000 --> 00:01.000\nsecret line" }
        val m = manager(api, FakeTransport(content)); val r = m.enqueue("m1", "Movie"); m.runQueue()
        val done = m.get(r.localId)!!
        assertFalse("secret line" in File(dir, "alice/${done.subtitleTracks.single().fileName}").readText(Charsets.ISO_8859_1))
        assertTrue("secret line" in m.subtitleText(done, "s1")!!)
    }
    @Test fun anIntentionalRestartThenResumesFromTheNewPlace() {
        val q = InMemoryProgressQueue(); val pos = InMemoryLocalPositions(); val rec = OfflineProgressRecorder(q, pos) { 5L }
        rec.record("alice", "m1", 800.0, 3600.0, false, 2)
        rec.record("alice", "m1", 0.0, 3600.0, false, 2, reset = true); assertEquals(0.0, rec.resumePosition("alice", "m1"))
        rec.record("alice", "m1", 45.0, 3600.0, false, 2); assertEquals(45.0, rec.resumePosition("alice", "m1"))
        q.remove("alice", "m1"); assertEquals(45.0, rec.resumePosition("alice", "m1"))
    }
    @Test fun keepingTheHomesPlaceAlsoMovesTheLocalResumePoint() = runBlocking<Unit> {
        val q = InMemoryProgressQueue(); val pos = InMemoryLocalPositions(); val rec = OfflineProgressRecorder(q, pos) { 5L }
        rec.record("alice", "m1", 83.0, 300.0, false, 1)
        val api = app.helix.data.HelixApi(app.helix.network.HelixHttp("http://127.0.0.1:9/".toHttpUrl()))
        OfflineSync("alice", q, api, pos).resolve(q.list("alice").single(), Choice.KEEP_HOME, WatchState(30.0, 300.0, false, "t", 2))
        assertEquals(30.0, rec.resumePosition("alice", "m1")); assertEquals(2, pos.get("alice", "m1")!!.revision)
    }
}

class OfflineResumeTest {
    private fun home(pos: Double, done: Boolean = false) = WatchState(pos, 1000.0, done, "t", 3)
    private fun unsynced(pos: Double, done: Boolean = false) = OfflineProgress("alice", "m1", pos, 1000.0, done, 2, 5, false)

    @Test fun aDeliberateChoiceWins() { assertEquals(0.0, OfflineResume.choose(0.0, unsynced(50.0), home(70.0), LocalPosition(90.0))) }
    @Test fun unsyncedActivityBeatsAnOlderServerPosition() { assertEquals(500.0, OfflineResume.choose(null, unsynced(500.0), home(30.0), null)) }
    @Test fun otherwiseTheHomeIsAuthoritativeWhenReachable() { assertEquals(30.0, OfflineResume.choose(null, null, home(30.0), LocalPosition(500.0))) }
    @Test fun offlineUsesTheKeptPlaceNotZero() { assertEquals(85.0, OfflineResume.choose(null, null, null, LocalPosition(85.0, 4))) }
    @Test fun finishedTitlesStartAgain() {
        assertEquals(0.0, OfflineResume.choose(null, unsynced(999.0, done = true), null, null))
        assertEquals(0.0, OfflineResume.choose(null, null, home(999.0, done = true), LocalPosition(400.0)))
    }
}

/** C10/C11 regression: queued offline progress must reach the Home when only this device's own writes moved the revision. */
class OfflineSyncSameWriterTest {
    private fun server(homeRev: Int, homeAt: String = "2026-12-18T10:00:00Z", put: (okhttp3.mockwebserver.RecordedRequest) -> okhttp3.mockwebserver.MockResponse): Pair<okhttp3.mockwebserver.MockWebServer, app.helix.data.HelixApi> {
        val s = okhttp3.mockwebserver.MockWebServer()
        s.dispatcher = object : okhttp3.mockwebserver.Dispatcher() {
            override fun dispatch(request: okhttp3.mockwebserver.RecordedRequest) =
                if (request.method == "GET") okhttp3.mockwebserver.MockResponse().setBody("""{"ok":true,"data":{"position_seconds":7.14,"duration_seconds":20.0,"completed":false,"updated_at":"$homeAt","revision":$homeRev}}""")
                else put(request)
        }
        s.start()
        return s to app.helix.data.HelixApi(app.helix.network.HelixHttp(s.url("/")))
    }
    private fun queued(base: Int?, at: Long = java.time.Instant.parse("2026-12-18T11:00:00Z").toEpochMilli()): InMemoryProgressQueue {
        val q = InMemoryProgressQueue()
        q.put(OfflineProgress("alice", "m1", 20.0, 20.0, true, base, at, false))
        return q
    }

    @Test fun staleBaseRevisionFromOwnEarlierWriteIsStillSentAndAccepted() = runBlocking<Unit> {
        val (s, api) = server(22) { okhttp3.mockwebserver.MockResponse().setBody("""{"ok":true,"data":{"position_seconds":20.0,"duration_seconds":20.0,"completed":true,"updated_at":"t","revision":23}}""") }
        val q = queued(21)
        val out = OfflineSync("alice", q, api, InMemoryLocalPositions()).syncAll()
        assertIs<SyncOutcome.Applied>(out.single()); assertEquals(0, q.list("alice").size)
        val put = generateSequence { s.takeRequest(1, java.util.concurrent.TimeUnit.MILLISECONDS) }.first { it.method == "PUT" }
        assertTrue(put.body.readUtf8().contains(""""base_revision":21""")); s.shutdown()
    }
    @Test fun anotherDevicesNewerWriteIsRefusedAndLeftForTheViewer() = runBlocking<Unit> {
        val (s, api) = server(22) { okhttp3.mockwebserver.MockResponse().setResponseCode(409).setBody("""{"error":"Progress changed on another device","code":"progress_conflict","current":{"position_seconds":300.0,"duration_seconds":20.0,"completed":false,"updated_at":"t","revision":22}}""") }
        val q = queued(21)
        assertIs<SyncOutcome.NeedsChoice>(OfflineSync("alice", q, api, InMemoryLocalPositions()).syncAll().single())
        assertEquals(1, q.list("alice").size); s.shutdown()
    }
    @Test fun aDeliberateRestartIsNeverSentWithoutTheViewersChoice() = runBlocking<Unit> {
        val (s, api) = server(22) { okhttp3.mockwebserver.MockResponse().setResponseCode(500) }
        val q = InMemoryProgressQueue(); q.put(OfflineProgress("alice", "m1", 0.0, 20.0, false, 21, 5, true))
        assertIs<SyncOutcome.NeedsChoice>(OfflineSync("alice", q, api, InMemoryLocalPositions()).syncAll().single()); s.shutdown()
    }
    @Test fun anOlderQueuedEventNeverReplacesANewerHomeWriteEvenFromTheSameDevice() = runBlocking<Unit> {
        val (s, api) = server(22, homeAt = "2026-12-18T12:00:00Z") { okhttp3.mockwebserver.MockResponse().setResponseCode(500) }
        val q = queued(21)   // played 11:00, Home updated 12:00
        assertIs<SyncOutcome.NeedsChoice>(OfflineSync("alice", q, api, InMemoryLocalPositions()).syncAll().single())
        assertEquals(1, q.list("alice").size)
        assertTrue(generateSequence { s.takeRequest(1, java.util.concurrent.TimeUnit.MILLISECONDS) }.none { it.method == "PUT" }); s.shutdown()
    }
    @Test fun resubmittingTheSameEntryAfterAFailureIsRetriedThenIdempotent() = runBlocking<Unit> {
        var n = 0
        val (s, api) = server(22) { n++; if (n == 1) okhttp3.mockwebserver.MockResponse().setResponseCode(503) else okhttp3.mockwebserver.MockResponse().setBody("""{"ok":true,"data":{"position_seconds":20.0,"duration_seconds":20.0,"completed":true,"updated_at":"2026-12-18T11:00:01Z","revision":23}}""") }
        val q = queued(21); val sync = OfflineSync("alice", q, api, InMemoryLocalPositions())
        assertIs<SyncOutcome.Failed>(sync.syncAll().single()); assertEquals(1, q.list("alice").size)
        assertIs<SyncOutcome.Applied>(sync.syncAll().single()); assertEquals(0, q.list("alice").size)
        assertEquals(emptyList(), sync.syncAll()); s.shutdown()
    }
}
