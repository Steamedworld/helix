package app.helix.cinema.helix

import app.helix.cinema.OfflineStatus
import app.helix.offline.DownloadRecord
import app.helix.offline.DownloadStatus
import app.helix.offline.Reason
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull
import kotlin.test.assertTrue

/** Download rows come only from the Wave VI record: every status and reason maps to a row that says what is true. */
class HelixOfflineTest {
    private val now = 1_000_000_000L
    private fun rec(status: DownloadStatus, reason: String? = null, size: Long = 0, done: Long = 0, expires: Long? = null) =
        DownloadRecord("L1", "p", "https://home", "m1", "Film", status = status, reason = reason, sizeBytes = size, bytesDownloaded = done, expiresAt = expires, quality = "high")

    @Test fun completedInDateIsAvailable() {
        val r = HelixOffline.rowOf(rec(DownloadStatus.COMPLETED, size = 2L * 1024 * 1024 * 1024, done = 2L * 1024 * 1024 * 1024, expires = now + 1), "t1", now)
        assertEquals(OfflineStatus.Available, r.status); assertEquals(1f, r.fraction); assertEquals("t1", r.titleId)
        assertEquals("ON THIS DEVICE · HIGH · 2.0 GB", r.caption)
    }

    @Test fun completedPastLeaseIsExpiredNotAvailable() {
        val r = HelixOffline.rowOf(rec(DownloadStatus.COMPLETED, size = 10, done = 10, expires = now - 1), null, now)
        assertEquals(OfflineStatus.Expired, r.status); assertTrue(r.attention)
    }

    @Test fun downloadingShowsRealProgress() {
        val r = HelixOffline.rowOf(rec(DownloadStatus.DOWNLOADING, size = 200L * 1024 * 1024, done = 50L * 1024 * 1024), null, now)
        assertEquals(OfflineStatus.Downloading, r.status); assertEquals(0.25f, r.fraction)
        assertEquals("DOWNLOADING · 50 MB OF 200 MB · 25%", r.caption)
    }

    @Test fun unknownSizeHasNoInventedProgress() {
        val r = HelixOffline.rowOf(rec(DownloadStatus.QUEUED), null, now)
        assertEquals(OfflineStatus.Waiting, r.status); assertNull(r.fraction)
    }

    @Test fun preparingAndWaitingForWifi() {
        assertEquals(OfflineStatus.Preparing, HelixOffline.rowOf(rec(DownloadStatus.QUEUED, Reason.PREPARING), null, now).status)
        val p = HelixOffline.rowOf(rec(DownloadStatus.PAUSED, Reason.WAITING_FOR_NETWORK, 100, 10), null, now)
        assertEquals(OfflineStatus.Paused, p.status); assertTrue(p.caption.endsWith("WAITING FOR WI-FI"))
    }

    @Test fun refusalIsSaidPlainly() {
        val r = HelixOffline.rowOf(rec(DownloadStatus.FAILED, Reason.NOT_AUTHORIZED), null, now)
        assertEquals(OfflineStatus.Failed, r.status); assertEquals("FAILED · YOUR HOME DID NOT ALLOW THIS DOWNLOAD", r.caption)
    }
}
