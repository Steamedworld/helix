package app.helix.cinema

// Cinema OS presentation contract. Screens talk ONLY to CinemaSource (and the platform contracts in Platform.kt).
// The shapes follow the existing Helix API (MediaItem / WatchState / Library). Production: HelixCinemaSource in
// :cinema-helix over /api/v1. Design review: the demonstration adapter in :cinema-demo (debug builds only).

enum class TitleKind { Film, Series }
enum class Framing { Clean, Provisional }
enum class ThreadState { Saved, OnDevice, Waiting, TwoPlaces, Watched }

data class Art(val backdrop: String, val thumb: String, val poster: String?, val framing: Framing)
data class Episode(
    val season: Int, val number: Int, val title: String, val runtimeMin: Int,
    /** The media item that plays this episode; null in fixtures (the title's own id plays). */
    val id: String? = null, val watched: Boolean = false, val fraction: Float? = null, val playable: Boolean = true,
)
data class Cast(val name: String, val role: String)
data class Edition(val name: String, val spec: String)

data class CinemaTitle(
    val id: String, val title: String, val kind: TitleKind, val genre: String, val year: Int, val runtimeMin: Int,
    val director: String, val country: String, val hue: Float, val quality: String, val audio: String,
    val sources: List<String>, val cast: List<Cast>, val synopsis: String,
    val editions: List<Edition> = emptyList(), val seasons: List<List<Episode>> = emptyList(), val art: Art,
)

data class Progress(
    val titleId: String, val fraction: Float, val minutesLeft: Int, val state: ThreadState,
    val secondFraction: Float? = null, val episode: Pair<Int, Int>? = null,
)

enum class Permission { Own, Play, View, None, Legacy }
data class Home(
    val id: String, val name: String, val reachable: Boolean, val permission: Permission, val status: String?,
    val since: String?, val libraries: List<Pair<String, String>>, val sync: String?, val identity: String?,
)
data class Member(val id: String, val name: String, val role: String, val me: Boolean = false)
data class CinemaCollection(val id: String, val title: String, val type: String, val scope: String, val rule: String, val titleIds: List<String>)
data class Device(val id: String, val name: String, val kind: String, val here: Boolean, val lastSeen: String, val receiver: String?)
enum class LeaseState { Done, Active, Paused, Failed, Queued }
enum class LeaseThread { Local, Offline, Pending, Conflict, Complete }
data class Lease(
    val deviceId: String, val titleId: String, val episodeLabel: String?, val state: LeaseState, val size: String,
    val expires: String, val thread: LeaseThread, val pct: Int, val pct2: Int?, val downloadPct: Int?, val note: String, val expiring: Boolean,
)
data class Lane(val id: String, val label: String, val titleIds: List<String>)
data class HistoryEntry(val titleId: String, val whenLabel: String, val episodeLabel: String?)
enum class HomeState { Normal, Loading, Degraded, Unreachable, Empty }
enum class LibraryKind { All, Film, Series }
enum class LibrarySort { Title, Year, Recent }
data class LibraryQuery(val kind: LibraryKind = LibraryKind.All, val genre: String? = null, val source: String? = null, val sort: LibrarySort = LibrarySort.Title, val q: String? = null)

interface CinemaSource {
    val isDemo: Boolean
    val label: String
    fun titles(): List<CinemaTitle>
    fun title(id: String): CinemaTitle?
    fun library(q: LibraryQuery): List<CinemaTitle>
    fun lanes(): List<Lane>
    fun progress(titleId: String): Progress?
    fun continueWatching(): List<Progress>
    fun history(): List<HistoryEntry>
    fun watchlist(): List<String>
    fun toggleWatchlist(titleId: String)
    fun collections(): List<CinemaCollection>
    fun homes(): List<Home>
    fun members(): List<Member>
    fun devices(): List<Device>
    fun leases(): List<Lease>
    fun genres(): List<String>
    /** Mutation counter: composables read it so they recompose after toggles. */
    fun version(): Int
    fun homeState(): HomeState
    fun setHomeState(s: HomeState)

    /** Wave VIII-Q: Helix Intelligence. Review builds without a Home answer honestly with [NoIntelligence]; nothing is fabricated. */
    val intelligence: IntelligenceSource get() = NoIntelligence
    /** Wave XI-C..F: member cultural experiences. Off unless a Home with the Cultural Bridge is behind this source. */
    val cultural: CulturalSource get() = NoCulture

    /** Wave IX: read-only Home health for administrators. Writes are web-only. */
    val administration: AdministrationSource get() = NoAdministration

    /** Why the library is not available, in the Home's or the platform's words; null when it is. */
    fun unavailableReason(): String? = null
    /** Ask the Home again (after Unreachable). */
    fun reload() {}
    /** Hints from screens: load what this screen needs if it is not loaded yet. Reads stay synchronous. */
    fun ensureTitle(id: String) {}
    fun ensureLibrary(q: LibraryQuery) {}
    fun ensureCollections() {}
    /** After playback or a handoff: fetch the confirmed place for this title. */
    fun refreshProgress(id: String) {}
    /** The title a playable item belongs to (a film is itself; an episode belongs to its series), loaded so it can be shown. */
    suspend fun titleForPlay(playId: String): String? = playId.takeIf { title(it) != null }
}

/**
 * What plays for a title: a film is itself; a series plays the episode it resumes at, else the first unwatched playable
 * one. Null while a series' episodes are not loaded. (Review fixtures have episodes without ids; they play as the title.)
 */
fun CinemaTitle.playTarget(p: Progress?): String? {
    if (kind != TitleKind.Series) return id
    val all = seasons.flatten()
    val cur = p?.episode?.let { (sn, en) -> all.firstOrNull { it.season == sn && it.number == en } }
    return (cur ?: all.firstOrNull { it.playable && !it.watched } ?: all.firstOrNull())?.let { it.id ?: id }
}
