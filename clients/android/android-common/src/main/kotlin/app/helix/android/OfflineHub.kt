package app.helix.android

import android.content.Context
import app.helix.network.ApiException
import app.helix.offline.*
import kotlinx.coroutines.*
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import java.io.File

/**
 * App-wide offline coordinator. Everything lives in the app's private storage (`filesDir/offline`, never shared
 * storage, never the gallery or Downloads folder). Media, saved subtitles and the download index are encrypted with
 * Keystore-wrapped keys; queued progress and resume places (title ids and times) are not. Each household member gets
 * their own manager, store directory and progress queue. This is protection at rest, not DRM.
 *
 * Honest limits: downloads run while the app process is alive (queue state survives process death and resumes on next
 * launch via [start]); there is no background service yet. Uninstalling the app removes private storage with it.
 */
class OfflineHub(private val context: Context, private val container: AppContainer) {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private val root = File(context.filesDir, "offline")
    private val store = FileDownloadStore(root, AndroidKeystoreCipher("helix_offline_v1"))
    private val queue = FileProgressQueue(root)
    private val positions = FileLocalPositions(root)
    private val vault = MediaVault(AndroidKeystoreCipher("helix_offline_media_v1"))
    private val managers = HashMap<String, DownloadManager>()

    private val _items = MutableStateFlow<List<DownloadRecord>>(emptyList())
    val items: StateFlow<List<DownloadRecord>> = _items
    private val _notice = MutableStateFlow<String?>(null)
    val notice: StateFlow<String?> = _notice
    /** Progress conflicts waiting for the viewer's choice after reconnecting. */
    private val _conflicts = MutableStateFlow<List<SyncOutcome.NeedsChoice>>(emptyList())
    val conflicts: StateFlow<List<SyncOutcome.NeedsChoice>> = _conflicts

    var limitBytes: Long?
        get() = context.getSharedPreferences("helix", Context.MODE_PRIVATE).getLong("offline_limit", 0L).takeIf { it > 0 }
        set(v) { context.getSharedPreferences("helix", Context.MODE_PRIVATE).edit().putLong("offline_limit", v ?: 0L).apply(); managers.clear() }

    @Synchronized private fun manager(userId: String): DownloadManager? {
        val m = container.manager() ?: return null
        return managers.getOrPut(userId) {
            DownloadManager(userId, m.baseUrl.toString(), root, store, HttpLeaseApi(m.http), OkHttpTransport(m.baseUrl, m),
                StoragePolicy(maxTotalBytes = limitBytes), FreeSpace { context.filesDir.usableSpace }, vault = vault, positions = positions)
        }
    }
    private fun currentUserId(): String? = (container.manager()?.state?.value as? app.helix.auth.AuthState.SignedIn)?.user?.id

    private fun refresh() { _items.value = currentUserId()?.let { manager(it)?.list() }.orEmpty() }

    /** Call when a member is signed in (app start, member switch): recover interrupted work, renew leases, reconcile progress. */
    fun start() {
        val uid = currentUserId() ?: return; val dm = manager(uid) ?: return
        refresh()
        scope.launch {
            dm.recover(); refresh()                         // may encrypt copies made by an earlier build
            dm.runQueue(); refresh()
            try { dm.syncLeases() } catch (_: ApiException) {}
            reconcile(uid); refresh()
        }
    }

    /** Send progress made offline to the Home now (after leaving the player). */
    fun syncProgress() { val uid = currentUserId() ?: return; scope.launch { reconcile(uid) } }

    private suspend fun reconcile(uid: String) {
        val api = container.api() ?: return
        val outcomes = runCatching { OfflineSync(uid, queue, api, positions).syncAll() }.getOrDefault(emptyList())
        _conflicts.value = outcomes.filterIsInstance<SyncOutcome.NeedsChoice>()
    }

    fun resolveConflict(c: SyncOutcome.NeedsChoice, choice: Choice) {
        val uid = currentUserId() ?: return; val api = container.api() ?: return
        scope.launch { OfflineSync(uid, queue, api, positions).resolve(c.device, choice, c.home); _conflicts.value = _conflicts.value - c }
    }

    fun download(itemId: String, title: String) {
        val uid = currentUserId() ?: return; val dm = manager(uid) ?: return
        scope.launch {
            // The Home's progress revision now is the baseline that later offline progress is reconciled against.
            val rev = runCatching { container.api()?.watchState(itemId)?.revision }.getOrNull()
            dm.enqueue(itemId, title, rev); refresh(); dm.runQueue(); refresh()
        }
    }
    fun pause(localId: String) { currentUserId()?.let { manager(it)?.pause(localId) }; refresh() }
    fun resume(localId: String) { val uid = currentUserId() ?: return; val dm = manager(uid) ?: return; dm.resume(localId); refresh(); scope.launch { dm.runQueue(); refresh() } }
    fun remove(localId: String) { val uid = currentUserId() ?: return; scope.launch { manager(uid)?.remove(localId); refresh() } }
    fun usedBytes(): Long = currentUserId()?.let { manager(it)?.usedBytes() } ?: 0
    fun recordFor(itemId: String): DownloadRecord? = items.value.firstOrNull { it.mediaItemId == itemId }

    /** The verified, in-date downloaded copy of a title, or null (then playback streams from the Home as usual). */
    fun playableCopy(itemId: String): DownloadRecord? {
        val uid = currentUserId() ?: return null; val dm = manager(uid) ?: return null
        return dm.list().firstOrNull { it.mediaItemId == itemId }?.takeIf { dm.playable(it) }
    }

    fun mediaUri(r: DownloadRecord) = "$OFFLINE_SCHEME://media/${r.localId}"
    fun subtitleUri(r: DownloadRecord, trackId: String) = "$OFFLINE_SCHEME://subtitle/${r.localId}/${android.net.Uri.encode(trackId)}"

    /** Opens an offline URI for the signed-in member only; another member's copies are not reachable. */
    fun openAsset(uri: android.net.Uri): OfflineAsset? {
        val dm = currentUserId()?.let { manager(it) } ?: return null
        val record = dm.get(uri.pathSegments.firstOrNull() ?: return null) ?: return null
        return when (uri.host) {
            "media" -> dm.openMedia(record)?.let { r -> object : OfflineAsset {
                override val length = r.length
                override fun readAt(position: Long, dst: ByteArray, off: Int, len: Int) = r.readAt(position, dst, off, len)
                override fun close() = r.close()
            } }
            "subtitle" -> dm.subtitleText(record, uri.pathSegments.getOrNull(1) ?: return null)?.toByteArray()?.let { bytes -> object : OfflineAsset {
                override val length = bytes.size.toLong()
                override fun readAt(position: Long, dst: ByteArray, off: Int, len: Int): Int {
                    if (position >= bytes.size) return -1
                    val n = minOf(len, bytes.size - position.toInt()); System.arraycopy(bytes, position.toInt(), dst, off, n); return n
                }
                override fun close() {}
            } }
            else -> null
        }
    }

    /** After a playback error: check the copy and mark it if it is damaged. */
    suspend fun verify(localId: String): Boolean = withContext(Dispatchers.IO) {
        val ok = currentUserId()?.let { manager(it)?.verify(localId) } ?: false
        refresh(); ok
    }

    fun expired(itemId: String): Boolean { val uid = currentUserId() ?: return false; val dm = manager(uid) ?: return false; return dm.list().firstOrNull { it.mediaItemId == itemId }?.let { dm.isExpired(it) } ?: false }

    fun progressRecorder() = OfflineProgressRecorder(queue, positions)
    fun unsyncedProgress(userId: String, itemId: String) = queue.list(userId).firstOrNull { it.mediaItemId == itemId }
    fun localPosition(userId: String, itemId: String) = positions.get(userId, itemId)
    /** Where this device would resume a title without asking the Home. */
    fun resumeSeconds(itemId: String): Double = currentUserId()?.let { progressRecorder().resumePosition(it, itemId) } ?: 0.0
    /** The Home told us where this member is: keep it for offline resume unless newer local activity is waiting. */
    fun noteHome(itemId: String, state: app.helix.data.WatchState) {
        val uid = currentUserId() ?: return
        if (unsyncedProgress(uid, itemId) == null) positions.noteHome(uid, itemId, state.position_seconds, state.completed, state.revision)
    }

    /** Sign-out of a member: their copies are deleted unless the viewer chose to keep them (default: delete). */
    fun onSignOut(userId: String?, policy: SignOutPolicy = SignOutPolicy.DELETE_DOWNLOADS) {
        val uid = userId ?: return; val dm = manager(uid) ?: return
        scope.launch { dm.signOut(policy); managers.remove(uid); refresh() }
    }
}
