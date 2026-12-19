package app.helix.offline

import app.helix.data.HelixApi
import app.helix.data.SaveResult
import app.helix.data.WatchState
import app.helix.model.HelixJson
import kotlinx.serialization.Serializable
import kotlinx.serialization.builtins.ListSerializer
import java.io.File
import kotlin.math.abs

/**
 * Progress made while offline. [baseRevision] is the Home's progress revision this device last knew; it is what makes
 * reconciliation safe: if the Home is still at that revision nobody else moved the title, otherwise we must not guess.
 * [reset] marks a deliberate restart / mark-unwatched, which is never merged away.
 */
@Serializable
data class OfflineProgress(
    val profileId: String, val mediaItemId: String, val positionSeconds: Double, val durationSeconds: Double? = null,
    val completed: Boolean = false, val baseRevision: Int? = null, val playedAt: Long, val reset: Boolean = false,
)

interface ProgressQueueStore {
    fun list(profileId: String): List<OfflineProgress>
    fun put(p: OfflineProgress)
    fun remove(profileId: String, mediaItemId: String)
}
class InMemoryProgressQueue : ProgressQueueStore {
    private val m = LinkedHashMap<Pair<String, String>, OfflineProgress>()
    @Synchronized override fun list(profileId: String) = m.values.filter { it.profileId == profileId }
    @Synchronized override fun put(p: OfflineProgress) { m[p.profileId to p.mediaItemId] = p }
    @Synchronized override fun remove(profileId: String, mediaItemId: String) { m.remove(profileId to mediaItemId) }
}
/** Crash-safe file queue, one file per member (kept in the same private directory as the downloads). */
class FileProgressQueue(private val root: File) : ProgressQueueStore {
    private fun f(p: String) = File(File(root, p.filter { it.isLetterOrDigit() || it == '-' || it == '_' }.ifEmpty { "_" }), "progress.json")
    @Synchronized override fun list(profileId: String): List<OfflineProgress> = try {
        f(profileId).takeIf { it.isFile }?.readText()?.let { HelixJson.decodeFromString(ListSerializer(OfflineProgress.serializer()), it) } ?: emptyList()
    } catch (e: Exception) { emptyList() }
    @Synchronized private fun write(p: String, l: List<OfflineProgress>) {
        val t = f(p); t.parentFile.mkdirs(); val tmp = File(t.parentFile, "progress.json.tmp")
        tmp.writeText(HelixJson.encodeToString(ListSerializer(OfflineProgress.serializer()), l))
        java.nio.file.Files.move(tmp.toPath(), t.toPath(), java.nio.file.StandardCopyOption.REPLACE_EXISTING, java.nio.file.StandardCopyOption.ATOMIC_MOVE)
    }
    @Synchronized override fun put(p: OfflineProgress) { write(p.profileId, list(p.profileId).filter { it.mediaItemId != p.mediaItemId } + p) }
    @Synchronized override fun remove(profileId: String, mediaItemId: String) { write(profileId, list(profileId).filter { it.mediaItemId != mediaItemId }) }
}

/** Records offline playback locally. The latest position wins WITHIN this device; the base revision of the first entry is kept. */
class OfflineProgressRecorder(private val queue: ProgressQueueStore, private val positions: LocalPositionStore? = null, private val clock: () -> Long = System::currentTimeMillis) {
    /** Where to resume an offline title: the last position reached on this device, even after the queue entry synced. A finished or reset title restarts at 0. */
    fun resumePosition(profileId: String, mediaItemId: String): Double =
        queue.list(profileId).firstOrNull { it.mediaItemId == mediaItemId }?.let { if (it.completed) 0.0 else it.positionSeconds }
            ?: positions?.get(profileId, mediaItemId)?.seconds ?: 0.0

    fun record(profileId: String, mediaItemId: String, positionSeconds: Double, durationSeconds: Double?, completed: Boolean, knownRevision: Int?, reset: Boolean = false) {
        if (completed) positions?.remove(profileId, mediaItemId)
        else positions?.put(profileId, mediaItemId, LocalPosition(positionSeconds, knownRevision ?: positions.get(profileId, mediaItemId)?.revision))
        val prev = queue.list(profileId).firstOrNull { it.mediaItemId == mediaItemId }
        queue.put(OfflineProgress(profileId, mediaItemId, positionSeconds, durationSeconds, completed,
            baseRevision = prev?.baseRevision ?: knownRevision, playedAt = clock(), reset = (prev?.reset ?: false) || reset))
    }
}

/**
 * Where an offline copy starts. A deliberate choice wins; then activity on this device the Home has not seen yet (an
 * older server position must not override it); then the Home when it can be asked; then the last place kept here.
 */
object OfflineResume {
    fun choose(requested: Double?, unsynced: OfflineProgress?, home: WatchState?, local: LocalPosition?): Double = when {
        requested != null && requested >= 0 -> requested
        unsynced != null -> if (unsynced.completed) 0.0 else unsynced.positionSeconds
        home != null -> if (home.completed) 0.0 else home.position_seconds
        else -> local?.seconds ?: 0.0
    }
}

sealed interface Reconciliation {
    /** Safe to write: nothing else moved this title since [baseRevision]. */
    data class Apply(val baseRevision: Int, val force: Boolean = false) : Reconciliation
    /** The Home already has equivalent progress, or the entry is stale and carries no deliberate intent. Discard it. */
    data class Drop(val reason: String) : Reconciliation
    /** Another device moved this title and the two disagree: the viewer decides. Never auto-resolved by "largest wins". */
    data class NeedsChoice(val home: WatchState, val device: OfflineProgress) : Reconciliation
}
enum class Choice { KEEP_HOME, USE_THIS_DEVICE }

object ProgressReconciler {
    const val TOLERANCE_SECONDS = 5.0

    fun decide(entry: OfflineProgress, home: WatchState?): Reconciliation {
        // The Home has never seen this title for this member: ours is the only history.
        if (home == null) return Reconciliation.Apply(baseRevision = 0)
        // Nobody else wrote since we last looked: a plain, ordered write.
        if (entry.baseRevision != null && home.revision == entry.baseRevision) return Reconciliation.Apply(home.revision)
        // Someone else wrote. Identical (within tolerance) means nothing is lost either way.
        if (!entry.reset && home.completed == entry.completed && abs(home.position_seconds - entry.positionSeconds) <= TOLERANCE_SECONDS)
            return Reconciliation.Drop("already_in_sync")
        return Reconciliation.NeedsChoice(home, entry)
    }
}

sealed interface SyncOutcome {
    val mediaItemId: String
    data class Applied(override val mediaItemId: String) : SyncOutcome
    data class Dropped(override val mediaItemId: String, val reason: String) : SyncOutcome
    data class NeedsChoice(override val mediaItemId: String, val home: WatchState, val device: OfflineProgress) : SyncOutcome
    data class Failed(override val mediaItemId: String, val retryLater: Boolean) : SyncOutcome
}

/**
 * After reconnecting: for each queued entry of THIS member, read the Home's authoritative state and reconcile.
 * [api] must be the session of [profileId] — another member's queue is never sent through it.
 */
class OfflineSync(private val profileId: String, private val queue: ProgressQueueStore, private val api: HelixApi, private val positions: LocalPositionStore? = null) {
    suspend fun syncAll(): List<SyncOutcome> = queue.list(profileId).map { syncOne(it) }

    private suspend fun syncOne(e: OfflineProgress): SyncOutcome {
        if (e.profileId != profileId) return SyncOutcome.Failed(e.mediaItemId, retryLater = false)
        val home = try { api.watchState(e.mediaItemId) } catch (x: app.helix.network.ApiException) { return SyncOutcome.Failed(e.mediaItemId, retryable(x)) }
        return when (val d = ProgressReconciler.decide(e, home)) {
            is Reconciliation.Drop -> { queue.remove(profileId, e.mediaItemId); home?.let { noteHome(e.mediaItemId, it) }; SyncOutcome.Dropped(e.mediaItemId, d.reason) }
            // The revision moved. That is not proof another device wrote: this device's own earlier writes move it too, and
            // only the Home knows the writer. So offer the write with the revision we saw and let the Home arbitrate: it
            // accepts the same writer continuing and answers 409 when another device wrote, which becomes the viewer's choice
            // below. A deliberate restart (reset) is never sent without the viewer's choice.
            is Reconciliation.NeedsChoice ->
                if (!e.reset && e.baseRevision != null && newerThanHome(e, d.home)) write(e, e.baseRevision, force = false)
                else SyncOutcome.NeedsChoice(e.mediaItemId, d.home, d.device)
            is Reconciliation.Apply -> write(e, d.baseRevision, d.force)
        }
    }

    /** The viewer's decision for a [SyncOutcome.NeedsChoice]. */
    suspend fun resolve(e: OfflineProgress, choice: Choice, home: WatchState? = null): SyncOutcome = when (choice) {
        Choice.KEEP_HOME -> { queue.remove(profileId, e.mediaItemId); if (home != null) noteHome(e.mediaItemId, home) else positions?.remove(profileId, e.mediaItemId); SyncOutcome.Dropped(e.mediaItemId, "kept_home") }
        Choice.USE_THIS_DEVICE -> write(e, e.baseRevision ?: 0, force = true)
    }

    private suspend fun write(e: OfflineProgress, base: Int, force: Boolean): SyncOutcome = try {
        when (val r = api.saveProgressChecked(e.mediaItemId, e.positionSeconds, e.durationSeconds, e.completed, base, force)) {
            is SaveResult.Saved -> { queue.remove(profileId, e.mediaItemId); noteHome(e.mediaItemId, r.state); SyncOutcome.Applied(e.mediaItemId) }
            // Raced with another device between read and write: re-decide next sync, never overwrite.
            is SaveResult.Conflict -> SyncOutcome.NeedsChoice(e.mediaItemId, r.current, e)
        }
    } catch (x: app.helix.network.ApiException) { SyncOutcome.Failed(e.mediaItemId, retryable(x)) }

    /**
     * Same device is not proof of order: an older queued event must not replace a newer write the Home already holds,
     * even from this device. Only an entry played at or after the Home's last update is offered; an unreadable
     * timestamp is treated as "not known to be newer" and left to the viewer.
     */
    private fun newerThanHome(e: OfflineProgress, home: WatchState): Boolean =
        runCatching { java.time.Instant.parse(home.updated_at).toEpochMilli() <= e.playedAt }.getOrDefault(false)

    private fun noteHome(itemId: String, w: WatchState) { positions?.noteHome(profileId, itemId, w.position_seconds, w.completed, w.revision) }

    private fun retryable(x: app.helix.network.ApiException) = x is app.helix.network.ApiException.Offline || x is app.helix.network.ApiException.Timeout || x is app.helix.network.ApiException.Server || x is app.helix.network.ApiException.RateLimited
}
