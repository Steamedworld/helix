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
 * storage, never the gallery or Downloads folder). Download metadata is encrypted with a Keystore key. Each household
 * member gets their own manager, store directory and progress queue.
 *
 * Honest limits: downloads run while the app process is alive (queue state survives process death and resumes on next
 * launch via [start]); there is no background service yet. Uninstalling the app removes private storage with it.
 */
class OfflineHub(private val context: Context, private val container: AppContainer) {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private val root = File(context.filesDir, "offline")
    private val store = FileDownloadStore(root, AndroidKeystoreCipher("helix_offline_v1"))
    private val queue = FileProgressQueue(root)
    private val managers = HashMap<String, DownloadManager>()
    private var worker: Job? = null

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

    private fun manager(userId: String): DownloadManager? {
        val m = container.manager() ?: return null
        return managers.getOrPut(userId) {
            DownloadManager(userId, m.baseUrl.toString(), root, store, HttpLeaseApi(m.http), OkHttpTransport(m.baseUrl, m),
                StoragePolicy(maxTotalBytes = limitBytes), FreeSpace { context.filesDir.usableSpace })
        }
    }
    private fun currentUserId(): String? = (container.manager()?.state?.value as? app.helix.auth.AuthState.SignedIn)?.user?.id

    private fun refresh() { _items.value = currentUserId()?.let { manager(it)?.list() }.orEmpty() }

    /** Call when a member is signed in (app start, member switch): recover interrupted work, renew leases, reconcile progress. */
    fun start() {
        val uid = currentUserId() ?: return; val dm = manager(uid) ?: return
        dm.recover(); refresh()
        worker?.cancel()
        worker = scope.launch {
            dm.runQueue(); refresh()
            try { dm.syncLeases() } catch (_: ApiException) {}
            reconcile(uid); refresh()
        }
    }

    private suspend fun reconcile(uid: String) {
        val api = container.api() ?: return
        val outcomes = runCatching { OfflineSync(uid, queue, api).syncAll() }.getOrDefault(emptyList())
        _conflicts.value = outcomes.filterIsInstance<SyncOutcome.NeedsChoice>()
    }

    fun resolveConflict(c: SyncOutcome.NeedsChoice, choice: Choice) {
        val uid = currentUserId() ?: return; val api = container.api() ?: return
        scope.launch { OfflineSync(uid, queue, api).resolve(c.device, choice); _conflicts.value = _conflicts.value - c }
    }

    fun download(itemId: String, title: String) {
        val uid = currentUserId() ?: return; val dm = manager(uid) ?: return
        worker?.cancel()
        worker = scope.launch {
            // The Home's progress revision now is the baseline that later offline progress is reconciled against.
            val rev = runCatching { container.api()?.watchState(itemId)?.revision }.getOrNull()
            dm.enqueue(itemId, title, rev); refresh(); dm.runQueue(); refresh()
        }
    }
    fun pause(localId: String) { currentUserId()?.let { manager(it)?.pause(localId) }; refresh() }
    fun resume(localId: String) { val uid = currentUserId() ?: return; val dm = manager(uid) ?: return; dm.resume(localId); refresh(); worker = scope.launch { dm.runQueue(); refresh() } }
    fun remove(localId: String) { val uid = currentUserId() ?: return; scope.launch { manager(uid)?.remove(localId); refresh() } }
    fun usedBytes(): Long = currentUserId()?.let { manager(it)?.usedBytes() } ?: 0
    fun recordFor(itemId: String): DownloadRecord? = items.value.firstOrNull { it.mediaItemId == itemId }

    /** The verified, in-date local file for a title, or null (then playback streams from the Home as usual). */
    fun playableFile(itemId: String): Pair<File, DownloadRecord>? {
        val uid = currentUserId() ?: return null; val dm = manager(uid) ?: return null
        val r = dm.list().firstOrNull { it.mediaItemId == itemId } ?: return null
        return dm.fileFor(r)?.let { it to r }
    }
    fun expired(itemId: String): Boolean { val uid = currentUserId() ?: return false; val dm = manager(uid) ?: return false; return dm.list().firstOrNull { it.mediaItemId == itemId }?.let { dm.isExpired(it) } ?: false }

    fun progressRecorder() = OfflineProgressRecorder(queue)
    fun localProgress(userId: String, itemId: String) = queue.list(userId).firstOrNull { it.mediaItemId == itemId }

    /** Sign-out of a member: their copies are deleted unless the viewer chose to keep them (default: delete). */
    fun onSignOut(userId: String?, policy: SignOutPolicy = SignOutPolicy.DELETE_DOWNLOADS) {
        val uid = userId ?: return; val dm = manager(uid) ?: return
        scope.launch { dm.signOut(policy); managers.remove(uid); refresh() }
    }
}
