package app.helix.offline

import app.helix.network.ApiException
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.sync.Mutex
import java.io.File
import java.io.IOException
import java.security.MessageDigest
import java.util.UUID

/** Free-space source; replaced by StatFs on Android and by a fake in tests. */
fun interface FreeSpace { fun usableBytes(dir: File): Long }

/**
 * Persistent download queue for ONE household member on ONE Home.
 *
 * Guarantees:
 *  - files live only under [root] (the app's private directory); nothing outside it is ever created or deleted;
 *  - state is written to [store] at every transition, so after a crash/process death [recover] resumes the queue;
 *  - a copy is playable only after its size and SHA-256 match what the Home authorized;
 *  - a disconnected device can't learn of revocation: on reconnect [syncLeases] deletes copies whose authorization the
 *    Home ended, and [playable] refuses copies whose lease has expired. Neither is DRM — the device owner controls the OS.
 */
class DownloadManager(
    private val profileId: String,
    private val homeUrl: String,
    private val root: File,
    private val store: DownloadStore,
    private val api: LeaseApi,
    private val transport: DownloadTransport,
    private val policy: StoragePolicy = StoragePolicy(),
    private val freeSpace: FreeSpace = FreeSpace { it.usableSpace },
    private val clock: () -> Long = System::currentTimeMillis,
    /** Wave VI: when set, copies are encrypted at rest as they arrive (seekable). Use [openMedia]; [fileFor] then returns null so ciphertext is never handed to a player as a plain file. */
    private val vault: MediaVault? = null,
    private val positions: LocalPositionStore? = null,
) {
    private val dir = File(root, profileId.filter { it.isLetterOrDigit() || it == '-' || it == '_' }.ifEmpty { "_" })
    private val stops = java.util.concurrent.ConcurrentHashMap<String, Boolean>()

    /** Only one transfer loop (screen or background worker) may run at a time. */
    private val running = Mutex()

    private fun part(r: DownloadRecord) = File(dir, "${r.localId}.part")
    private fun bin(r: DownloadRecord) = File(dir, "${r.localId}.bin")
    private fun inside(f: File) = f.canonicalPath.startsWith(root.canonicalPath + File.separator)
    /** Binds ciphertext to one member and one copy. */
    private fun vaultId(r: DownloadRecord) = "$profileId/${r.localId}"
    private fun subtitleId(name: String) = "$profileId/$name"
    private fun openSink(r: DownloadRecord): ByteSink = vault?.openSink(part(r), vaultId(r), r.sizeBytes) ?: FileSink(part(r), r.sizeBytes)
    /** Bytes of an unfinished copy that are safely stored. */
    private fun held(r: DownloadRecord): Long = part(r).let { p -> if (!p.isFile) 0 else vault?.persistedLength(p, vaultId(r)) ?: p.length() }
    private fun deleteFiles(r: DownloadRecord) {
        listOf(part(r), bin(r), File(dir, "${r.localId}.enc")).forEach { if (inside(it)) it.delete() }
        positions?.remove(profileId, r.mediaItemId)
        // Subtitles saved with the copy live under the same private directory and go with it.
        dir.listFiles()?.filter { it.name.startsWith("${r.localId}.") && it.name.endsWith(".vtt") }?.forEach { if (inside(it)) it.delete() }
    }
    private fun save(r: DownloadRecord): DownloadRecord { store.put(r); return r }

    fun list(): List<DownloadRecord> = store.list(profileId).sortedBy { it.createdAt }
    fun get(localId: String) = store.get(profileId, localId)

    /** Bytes held (completed + partial) by this member's copies. */
    fun usedBytes(): Long = list().sumOf { if (it.status == DownloadStatus.COMPLETED) it.sizeBytes else it.bytesDownloaded }

    /** Queue a title. One live copy per title: asking again returns the existing record. */
    fun enqueue(mediaItemId: String, title: String, baseRevision: Int? = null, quality: String = "original"): DownloadRecord {
        list().firstOrNull { it.mediaItemId == mediaItemId && it.status != DownloadStatus.FAILED }?.let { existing ->
            // Asking for another quality while the first has not finished replaces it; a finished copy is kept until the user removes it.
            if (existing.quality == quality || existing.status == DownloadStatus.COMPLETED) return existing
            deleteFiles(existing); store.remove(profileId, existing.localId)
            existing.leaseId?.let { id -> runCatching { kotlinx.coroutines.runBlocking { api.release(id) } } }
            return save(DownloadRecord(UUID.randomUUID().toString(), profileId, homeUrl, mediaItemId, title, createdAt = clock(), baseRevision = baseRevision, quality = quality))
        }
        list().firstOrNull { it.mediaItemId == mediaItemId }?.let { deleteFiles(it); store.remove(profileId, it.localId) }
        return save(DownloadRecord(UUID.randomUUID().toString(), profileId, homeUrl, mediaItemId, title, createdAt = clock(), baseRevision = baseRevision, quality = quality))
    }

    fun pause(localId: String) { stops[localId] = true; get(localId)?.takeIf { it.status in ACTIVE }?.let { save(it.copy(status = DownloadStatus.PAUSED, reason = Reason.USER_PAUSED)) } }
    fun resume(localId: String) { stops.remove(localId); get(localId)?.takeIf { it.status == DownloadStatus.PAUSED || it.status == DownloadStatus.FAILED && it.reason != Reason.NOT_AUTHORIZED }?.let { save(it.copy(status = DownloadStatus.QUEUED, reason = null, attempts = if (it.status == DownloadStatus.FAILED) 0 else it.attempts)) } }
    fun retry(localId: String) = resume(localId)

    /** Cancel an unfinished download: partial data is deleted and the lease released (best effort). */
    suspend fun cancel(localId: String) = remove(localId)

    /** Delete a copy (finished or not), free its space and tell the Home the lease is no longer needed. */
    suspend fun remove(localId: String) {
        val r = get(localId) ?: return
        stops[localId] = true
        deleteFiles(r); store.remove(profileId, localId)
        r.leaseId?.let { try { api.release(it) } catch (_: Exception) { /* offline: the lease simply expires */ } }
        stops.remove(localId)
    }

    /**
     * After a crash / restart: anything mid-flight goes back to the queue, orphaned partial files are removed and
     * copies stored before encryption existed are encrypted. Skipped while a transfer loop is running.
     */
    fun recover() {
        if (!running.tryLock()) return
        try {
            list().filter { it.status in ACTIVE }.forEach { save(it.copy(status = DownloadStatus.QUEUED, reason = null)) }
            if (vault != null) {
                list().forEach { secure(it, vault) }
                // An encrypted copy that is cut short or has an unreadable header would never open: say so now.
                list().filter { it.status == DownloadStatus.COMPLETED && bin(it).let { f -> f.isFile && vault.isVaultFile(f) } && vault.plainLength(bin(it), vaultId(it)) != it.sizeBytes }
                    .forEach { save(it.copy(status = DownloadStatus.FAILED, reason = Reason.CORRUPT, bytesDownloaded = 0)) }
            }
            val known = list()
            known.filter { it.status == DownloadStatus.COMPLETED && !bin(it).isFile }.forEach { save(it.copy(status = DownloadStatus.FAILED, reason = Reason.FILE_MISSING)) }
            val live = known.map { it.localId }.toSet()   // includes damaged copies: they are only removed by the viewer
            dir.listFiles()?.filter { (it.name.endsWith(".part") || it.name.endsWith(".bin") || it.name.endsWith(".enc")) && (it.name.endsWith(".enc") || it.name.substringBeforeLast('.') !in live) }?.forEach { if (inside(it)) it.delete() }
        } finally { running.unlock() }
    }

    /**
     * Encrypt a plaintext copy left by an earlier build, in place. The plaintext is replaced only after the encrypted
     * copy verifies; without room for both, the copy is kept, marked, and not played. Replacing a file does not
     * forensically erase the old bytes from flash storage.
     */
    private fun secure(r: DownloadRecord, v: MediaVault) {
        val enc = File(dir, "${r.localId}.enc")
        fun replace(target: File) = java.nio.file.Files.move(enc.toPath(), target.toPath(), java.nio.file.StandardCopyOption.REPLACE_EXISTING)
        try {
            val whole = bin(r)
            if (r.status == DownloadStatus.COMPLETED && whole.isFile && !v.isVaultFile(whole)) {
                if (whole.length() != r.sizeBytes || sha256(whole) != r.sha256) { save(r.copy(status = DownloadStatus.FAILED, reason = Reason.CORRUPT)); return }
                if (freeSpace.usableBytes(dir) < r.sizeBytes + SECURE_MARGIN) { save(r.copy(reason = Reason.NEEDS_SECURING)); return }
                v.encryptFile(whole, enc, vaultId(r))
                if (v.sha256(enc, vaultId(r)) != r.sha256) { enc.delete(); save(r.copy(reason = Reason.NEEDS_SECURING)); return }
                replace(whole); save(r.copy(reason = null))
            }
            val partial = part(r)
            if (partial.isFile && partial.length() > 0 && !v.isVaultFile(partial)) {
                if (partial.length() > r.sizeBytes || freeSpace.usableBytes(dir) < partial.length() + SECURE_MARGIN) { partial.delete(); return }
                enc.delete()
                v.openSink(enc, vaultId(r), r.sizeBytes).use { sink ->
                    partial.inputStream().use { s -> val b = ByteArray(MediaVault.CHUNK); while (true) { val n = s.read(b); if (n < 0) break; sink.write(b, 0, n) } }
                }
                replace(partial)
            }
        } catch (e: IOException) { enc.delete(); save(r.copy(reason = Reason.NEEDS_SECURING)) }
    }

    /** Put transfers that stopped only because the Home could not be reached back in the queue. User pauses stay paused. */
    fun requeueInterrupted() {
        list().filter { it.reason == Reason.WAITING_FOR_NETWORK && (it.status == DownloadStatus.PAUSED || it.status == DownloadStatus.FAILED) }
            .forEach { save(it.copy(status = DownloadStatus.QUEUED, reason = null)) }
    }

    /** True while something will progress without the viewer: queued, mid-flight, being prepared or waiting for a connection. */
    fun hasPendingWork(): Boolean = list().any { it.status in ACTIVE || it.reason == Reason.WAITING_FOR_NETWORK }

    /** When the earliest copy being prepared on the Home should be asked about again, or null if none. */
    fun nextPreparationPoll(): Long? = list().filter { it.status == DownloadStatus.QUEUED && it.reason == Reason.PREPARING }.mapNotNull { it.nextPollAt }.minOrNull()

    /** Process queued downloads one after another. Returns when the queue is empty or nothing can progress. */
    suspend fun runQueue() {
        if (!running.tryLock()) return                       // another caller is already draining the queue
        try {
            while (true) {
                // A copy being prepared on the Home waits for its poll time instead of blocking the queue or spinning.
                val next = list().firstOrNull { it.status == DownloadStatus.QUEUED && (it.nextPollAt ?: 0) <= clock() } ?: return
                process(next)
            }
        } finally { running.unlock() }
    }

    private suspend fun process(start: DownloadRecord) {
        var r = save(start.copy(status = DownloadStatus.AUTHORIZING, reason = null))
        try {
            if (r.leaseId == null || r.fileUrl == null || (r.expiresAt ?: 0) <= clock()) {
                val lease = when (val out = api.authorizeOrPrepare(r.mediaItemId, r.quality)) {
                    is AuthorizeOutcome.Preparing -> {
                        // Optimized copy not finished on the Home yet: park it as queued with a poll time (no busy-wait).
                        save(r.copy(status = DownloadStatus.QUEUED, reason = Reason.PREPARING, nextPollAt = clock() + out.retryAfterSeconds * 1000L)); return
                    }
                    is AuthorizeOutcome.Ready -> out.lease
                }
                // The size is known only now: check storage before a single byte is requested.
                val reasonNoRoom = noRoomReason(lease.sizeBytes, existing = held(r))
                if (reasonNoRoom != null) { runCatching { api.release(lease.leaseId) }; save(r.copy(status = DownloadStatus.FAILED, reason = reasonNoRoom)); return }
                if (r.sha256 != null && r.sha256 != lease.sha256) { deleteFiles(r); r = r.copy(bytesDownloaded = 0) } // the file changed on the Home
                r = save(r.copy(leaseId = lease.leaseId, fileUrl = lease.fileUrl ?: "/api/v1/downloads/${lease.leaseId}/file", sizeBytes = lease.sizeBytes, sha256 = lease.sha256,
                    expiresAt = lease.expiresAt, maxExpiresAt = lease.maxExpiresAt, reason = null, nextPollAt = null))
            }
            dir.mkdirs()
            r = save(r.copy(status = DownloadStatus.DOWNLOADING, bytesDownloaded = held(r)))
            var lastSaved = r.bytesDownloaded; var counted = r.bytesDownloaded
            val done = openSink(r).use { sink ->
                transport.fetch(r.fileUrl!!, sink, r.sizeBytes, { stops[r.localId] == true }) { n ->
                    counted += n
                    if (counted - lastSaved >= 1_048_576 && get(r.localId) != null) { lastSaved = counted; store.put(r.copy(bytesDownloaded = counted)) }
                }
            }
            val current = get(r.localId) ?: return                           // removed while downloading
            if (!done) { if (current.status == DownloadStatus.DOWNLOADING) save(current.copy(status = DownloadStatus.PAUSED, reason = Reason.USER_PAUSED, bytesDownloaded = held(r))); return }
            if (finish(current)) saveTracks(get(current.localId) ?: current)
        } catch (e: CancellationException) { throw e
        } catch (e: ApiException) { handleApiFailure(r, e)
        } catch (e: SinkOverflow) { part(r).delete(); save(r.copy(status = DownloadStatus.FAILED, reason = Reason.CORRUPT, bytesDownloaded = 0))
        } catch (e: SinkFailure) { save(r.copy(status = DownloadStatus.FAILED, reason = Reason.NO_SPACE, bytesDownloaded = held(r)))
        } catch (e: IOException) {
            save(r.copy(status = DownloadStatus.FAILED, reason = if (e.message?.contains("space", true) == true) Reason.NO_SPACE else Reason.WAITING_FOR_NETWORK, bytesDownloaded = held(r)))
        }
    }

    private fun noRoomReason(size: Long, existing: Long): String? {
        val need = (size - existing).coerceAtLeast(0)
        policy.maxTotalBytes?.let { if (usedBytes() - existing + size > it) return Reason.OVER_LIMIT }
        dir.mkdirs()
        if (freeSpace.usableBytes(dir) - need < policy.reserveFreeBytes) return Reason.NO_SPACE
        return null
    }

    private fun finish(r: DownloadRecord): Boolean {
        save(r.copy(status = DownloadStatus.VERIFYING, bytesDownloaded = r.sizeBytes))
        val p = part(r)
        // With a vault the copy is verified by decrypting it; there is never a plaintext file to hash or delete.
        val actual = if (!p.isFile) null else if (vault != null) vault.sha256(p, vaultId(r)) else if (p.length() == r.sizeBytes) sha256(p) else null
        if (actual == null || actual != r.sha256) {
            p.delete()
            save(r.copy(status = if (r.attempts + 1 >= policy.maxAttempts) DownloadStatus.FAILED else DownloadStatus.QUEUED, reason = Reason.CORRUPT, attempts = r.attempts + 1, bytesDownloaded = 0))
            return false
        }
        java.nio.file.Files.move(p.toPath(), bin(r).toPath(), java.nio.file.StandardCopyOption.REPLACE_EXISTING)
        save(r.copy(status = DownloadStatus.COMPLETED, reason = null, completedAt = clock(), bytesDownloaded = r.sizeBytes))
        return true
    }

    /**
     * Save the copy's text subtitles (WebVTT, app-private, same lifetime as the media) and remember which audio/subtitle
     * tracks exist. Best effort: a Home that is unreachable here simply leaves the copy without extra tracks, and
     * tracks that cannot be used offline are listed with the reason instead of being silently dropped.
     */
    private suspend fun saveTracks(r: DownloadRecord) {
        val lease = r.leaseId ?: return
        val t = try { api.tracks(lease) } catch (e: CancellationException) { throw e } catch (_: Exception) { return }
        val audio = t.audio.filter { it.availableOffline }.map { OfflineAudioTrack(it.id, it.language, it.title, it.channels, it.isDefault, it.offlineIndex ?: 0) }
        val unsupported = t.audio.filter { !it.availableOffline }.map { UnsupportedTrack(it.id, "audio", it.language, it.unsupportedReason ?: "unsupported") } +
            t.subtitles.filter { !it.availableOffline }.map { UnsupportedTrack(it.id, "subtitle", it.language, it.unsupportedReason ?: "unsupported") }
        val saved = mutableListOf<OfflineSubtitleTrack>()
        for ((i, s) in t.subtitles.filter { it.availableOffline }.take(MAX_SUBTITLES).withIndex()) {
            val payload = try { api.subtitle(lease, s.id) } catch (e: CancellationException) { throw e } catch (_: Exception) { continue }
            if (payload.vtt.length > MAX_SUBTITLE_CHARS || !payload.vtt.startsWith("WEBVTT")) continue
            val name = "${r.localId}.$i.vtt"; val f = File(dir, name)
            if (!inside(f)) continue
            if (vault != null) f.writeBytes(vault.sealText(payload.vtt, subtitleId(name))) else f.writeText(payload.vtt)
            saved += OfflineSubtitleTrack(s.id, s.language, s.title, s.isDefault, s.isForced, s.isHearingImpaired, name)
        }
        save(r.copy(audioTracks = audio, subtitleTracks = saved, unsupportedTracks = unsupported))
    }

    /** Subtitle text of a saved track, only for a playable copy of this member. */
    fun subtitleText(r: DownloadRecord, trackId: String): String? {
        if (!playable(r)) return null
        val s = r.subtitleTracks.firstOrNull { it.id == trackId } ?: return null
        val f = File(dir, s.fileName)
        if (!inside(f) || !f.isFile) return null
        return if (vault != null) vault.openText(f.readBytes(), subtitleId(s.fileName)) else f.readText()
    }

    private suspend fun handleApiFailure(r: DownloadRecord, e: ApiException) {
        val p = held(r)
        when (e) {
            is ApiException.Offline, is ApiException.Timeout, is ApiException.RateLimited, is ApiException.Server ->
                save(r.copy(status = DownloadStatus.PAUSED, reason = Reason.WAITING_FOR_NETWORK, bytesDownloaded = p))
            is ApiException.SessionEnded, is ApiException.Unauthorized -> save(r.copy(status = DownloadStatus.PAUSED, reason = Reason.SIGNED_OUT, bytesDownloaded = p))
            is ApiException.Client -> if (e.code == "artifact_storage_full" || e.status == 507) save(r.copy(status = DownloadStatus.FAILED, reason = Reason.STORAGE_FULL_HOME))
            else if (e.code == "artifact_failed" || e.code == "artifact_encoder_unavailable" || e.code == "artifact_unsupported_source") save(r.copy(status = DownloadStatus.FAILED, reason = Reason.PREPARE_FAILED))
            else if (e.status == 410 || e.code == "lease_expired") {
                // Expired mid-queue: renew once, else the user must re-authorize.
                val renewed = r.leaseId?.let { runCatching { api.renew(it) }.getOrNull() }
                if (renewed != null) save(r.copy(status = DownloadStatus.QUEUED, expiresAt = renewed.expiresAt, bytesDownloaded = p))
                else save(r.copy(status = DownloadStatus.FAILED, reason = Reason.AUTHORIZATION_EXPIRED, bytesDownloaded = p))
            } else save(r.copy(status = DownloadStatus.FAILED, reason = Reason.NOT_AUTHORIZED))
            is ApiException.Forbidden, is ApiException.NotFound -> { deleteFiles(r); save(r.copy(status = DownloadStatus.FAILED, reason = Reason.NOT_AUTHORIZED, bytesDownloaded = 0)) }
            else -> save(r.copy(status = DownloadStatus.FAILED, reason = Reason.NOT_AUTHORIZED))
        }
    }

    /**
     * True when this copy may be played right now WITHOUT contacting the Home: finished, intact on disk, and within
     * its authorization window. An expired copy stays on disk (so renewing does not re-download) but will not play.
     */
    fun playable(r: DownloadRecord): Boolean =
        r.status == DownloadStatus.COMPLETED && bin(r).let { it.isFile && (if (vault != null) vault.plainLength(it, vaultId(r)) == r.sizeBytes else it.length() == r.sizeBytes) } && (r.expiresAt ?: 0) > clock()

    fun fileFor(r: DownloadRecord): File? = if (vault == null && playable(r)) bin(r) else null
    /** True when copies are encrypted and must be read through [openMedia]. */
    val encrypted: Boolean get() = vault != null
    /** Seekable plaintext reader for a playable copy, whether or not it is encrypted at rest. Caller closes it. */
    fun openMedia(r: DownloadRecord): MediaVault.Reader? = if (vault != null && playable(r)) runCatching { vault!!.open(bin(r), vaultId(r)) }.getOrNull() else null
    /** Re-check a finished copy after playback trouble. A damaged one is marked, kept on disk and can be fetched again. */
    fun verify(localId: String): Boolean {
        val r = get(localId)?.takeIf { it.status == DownloadStatus.COMPLETED } ?: return false
        val actual = if (vault != null) vault.sha256(bin(r), vaultId(r)) else bin(r).takeIf { it.isFile }?.let(::sha256)
        if (actual == r.sha256) return true
        save(r.copy(status = DownloadStatus.FAILED, reason = Reason.CORRUPT, bytesDownloaded = 0))
        return false
    }

    fun isExpired(r: DownloadRecord) = r.status == DownloadStatus.COMPLETED && (r.expiresAt ?: 0) <= clock()

    /**
     * Reconnected: renew leases nearing expiry and honour what the Home says. A lease the Home has ended (device revoked,
     * permission withdrawn, released elsewhere) removes the local copy; an expired-but-still-allowed lease is renewed.
     */
    suspend fun syncLeases(renewWithinMs: Long = 3L * 24 * 3600 * 1000): SyncReport {
        var renewed = 0; var removed = 0; var offline = false
        for (r in list().filter { it.status == DownloadStatus.COMPLETED && it.leaseId != null }) {
            if ((r.expiresAt ?: 0) - clock() > renewWithinMs) continue
            try {
                val l = api.renew(r.leaseId!!); save(r.copy(expiresAt = l.expiresAt, maxExpiresAt = l.maxExpiresAt)); renewed++
            } catch (e: ApiException.Offline) { offline = true; break }
            catch (e: ApiException.Timeout) { offline = true; break }
            catch (e: ApiException.SessionEnded) { break }
            catch (e: ApiException) {
                // 403 revoked / permission gone, 404 unknown, 410 beyond the absolute ceiling: the Home no longer authorizes this copy.
                if (e is ApiException.Forbidden || e is ApiException.NotFound || (e is ApiException.Client && e.status == 410)) { deleteFiles(r); store.remove(profileId, r.localId); removed++ }
            }
        }
        return SyncReport(renewed, removed, offline)
    }

    /** Sign-out: by default every offline copy of this member is deleted and its leases released (best effort). */
    suspend fun signOut(policyChoice: SignOutPolicy = SignOutPolicy.DELETE_DOWNLOADS) {
        if (policyChoice == SignOutPolicy.KEEP_DOWNLOADS) return
        for (r in list()) remove(r.localId)
        dir.takeIf { it.isDirectory && inside(it) }?.deleteRecursively()
        store.removeProfile(profileId)
    }

    private fun sha256(f: File): String {
        val md = MessageDigest.getInstance("SHA-256")
        f.inputStream().use { s -> val b = ByteArray(64 * 1024); while (true) { val n = s.read(b); if (n < 0) break; md.update(b, 0, n) } }
        return md.digest().joinToString("") { "%02x".format(it) }
    }

    companion object { private const val SECURE_MARGIN = 16L * 1024 * 1024; private const val MAX_SUBTITLES = 24; private const val MAX_SUBTITLE_CHARS = 2_000_000; private val ACTIVE = setOf(DownloadStatus.QUEUED, DownloadStatus.AUTHORIZING, DownloadStatus.DOWNLOADING, DownloadStatus.VERIFYING) }
}

data class SyncReport(val renewed: Int, val removed: Int, val offline: Boolean)
