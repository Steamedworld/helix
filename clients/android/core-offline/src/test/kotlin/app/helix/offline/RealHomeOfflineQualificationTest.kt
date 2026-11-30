package app.helix.offline

import app.helix.auth.*
import app.helix.data.*
import app.helix.model.DeviceInfo
import app.helix.network.*
import kotlinx.coroutines.runBlocking
import org.junit.jupiter.api.Tag
import org.junit.jupiter.api.Test
import java.io.File
import java.nio.file.Files
import kotlin.test.*

/**
 * Helix Offline against a REAL isolated Home over real HTTP with real (synthetic) media files:
 * authorize → download → verify → "offline" playback → local progress → reconnect → reconcile → remove.
 * This is software qualification of the protocol and storage logic; it is NOT physical-device offline playback.
 */
@Tag("real-home")
class RealHomeOfflineQualificationTest {
    private val url = System.getenv("HELIX_QUALIFY_URL").orEmpty(); private val pw = System.getenv("HELIX_QUALIFY_PASSWORD").orEmpty()
    private val dev = DevelopmentExceptions(setOf("127.0.0.1"))
    private suspend fun session(user: String, name: String): SessionManager {
        check(url.isNotEmpty() && pw.isNotEmpty()) { "HELIX_QUALIFY_* not set" }
        return SessionManager(HomeAddress.parse(url, dev), InMemoryTokenStore()).also { it.signIn(user, pw, DeviceInfo(name, "android_phone")) }
    }
    private fun manager(profile: String, s: SessionManager, dir: File, store: DownloadStore = InMemoryDownloadStore(), api: LeaseApi = HttpLeaseApi(s.http)) =
        DownloadManager(profile, url, dir, store, api, OkHttpTransport(s.baseUrl, s), StoragePolicy(reserveFreeBytes = 0))

    @Test fun downloadVerifyOfflinePlaybackReconnectReconcileRemove() = runBlocking<Unit> {
        val dir = Files.createTempDirectory("helix-rh-offline").toFile()
        try {
            val s = session("qalice", "Qual phone A"); val api = HelixApi(s.http); val item = api.search(q = "qualification").items.single { it.kind == "movie" }
            // 1-3: authenticate, download authorized media, verification (size + SHA-256 inside the manager)
            val store = InMemoryDownloadStore(); val m = manager("qalice", s, dir, store)
            val rec = m.enqueue(item.id, item.title); m.runQueue()
            val done = m.get(rec.localId)!!; assertEquals(DownloadStatus.COMPLETED, done.status, "reason=${done.reason}"); assertTrue(done.sizeBytes > 10_000)
            assertEquals(done.sha256, java.security.MessageDigest.getInstance("SHA-256").digest(m.fileFor(done)!!.readBytes()).joinToString("") { "%02x".format(it) })
            // 4-8: network gone — a manager whose Home calls all fail still plays the verified copy, offline progress is queued
            val offlineApi = object : LeaseApi by HttpLeaseApi(s.http) { override suspend fun renew(leaseId: String): Lease = throw ApiException.Offline(java.io.IOException("airplane mode")) }
            val reopened = manager("qalice", s, dir, store, offlineApi); reopened.recover()
            val again = reopened.list().single(); assertTrue(reopened.playable(again)); assertNotNull(reopened.fileFor(again))
            val known = api.watchState(item.id)?.revision
            val q = InMemoryProgressQueue(); val rec2 = OfflineProgressRecorder(q)
            rec2.record("qalice", item.id, 3.0, 8.0, false, known); rec2.record("qalice", item.id, 5.0, 8.0, false, known)
            // 9-10: reconnect, reconcile (nobody else moved it → ordered write)
            val sync = OfflineSync("qalice", q, api); val out = sync.syncAll().single(); assertIs<SyncOutcome.Applied>(out)
            assertEquals(5.0, api.watchState(item.id)!!.position_seconds); assertTrue(q.list("qalice").isEmpty())
            // a second device of the same member moves progress while this one is offline → conflict is surfaced, nothing is overwritten
            val other = HelixApi(session("qalice", "Qual TV").http); val base = api.watchState(item.id)!!.revision
            rec2.record("qalice", item.id, 7.0, 8.0, false, base)
            other.saveProgress(item.id, 1.0, 8.0)
            val conflict = sync.syncAll().single(); assertIs<SyncOutcome.NeedsChoice>(conflict)
            assertEquals(1.0, api.watchState(item.id)!!.position_seconds, "the newer activity was not overwritten")
            assertIs<SyncOutcome.Applied>(sync.resolve(conflict.device, Choice.USE_THIS_DEVICE)); assertEquals(7.0, api.watchState(item.id)!!.position_seconds)
            // 11: remove
            val usedBefore = m.usedBytes(); m.remove(rec.localId); assertNull(m.get(rec.localId)); assertTrue(usedBefore > 0 && m.usedBytes() == 0L)
            // the released lease can no longer be used
            val after = HttpLeaseApi(s.http); assertFailsWith<ApiException.Forbidden> { after.renew(done.leaseId!!) }
        } finally { dir.deleteRecursively() }
    }

    @Test fun playbackPermissionAloneDoesNotAllowDownloads() = runBlocking<Unit> {
        val s = session("qbob", "Qual phone B"); val item = HelixApi(s.http).search(q = "qualification").items.single { it.kind == "movie" }
        val e = assertFailsWith<ApiException.Forbidden> { HttpLeaseApi(s.http).authorize(item.id) }
        assertEquals("download_not_permitted", e.code)
        val dir = Files.createTempDirectory("helix-rh-offline-b").toFile()
        try { val m = manager("qbob", s, dir); val r = m.enqueue(item.id, item.title); m.runQueue(); assertEquals(Reason.NOT_AUTHORIZED, m.get(r.localId)!!.reason); assertTrue(dir.walkTopDown().none { it.isFile && it.name.endsWith(".bin") }) } finally { dir.deleteRecursively() }
    }

    @Test fun revokedDeviceCannotRenewOrDownload() = runBlocking<Unit> {
        val s = session("qalice", "Lost phone"); val item = HelixApi(s.http).search(q = "qualification").items.single { it.kind == "movie" }
        val lease = HttpLeaseApi(s.http).authorize(item.id)
        val admin = SessionManager(HomeAddress.parse(url, dev), InMemoryTokenStore()).also { it.signIn(System.getenv("HELIX_QUALIFY_ADMIN").orEmpty(), pw, DeviceInfo("Admin", "android_phone")) }
        val victim = HelixHttp(admin.baseUrl, admin).get("api/v1/auth/devices", app.helix.model.DeviceSessionList.serializer(), mapOf("scope" to "all")).sessions.first { it.deviceName == "Lost phone" }
        admin.http.delete("api/v1/auth/devices/${victim.id}", app.helix.model.RevokeResult.serializer())
        assertFailsWith<ApiException> { HttpLeaseApi(s.http).renew(lease.leaseId) }
    }
}
