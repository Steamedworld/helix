package app.helix.cinema.helix

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import app.helix.cinema.*
import app.helix.data.HelixApi
import app.helix.data.ItemCard
import app.helix.network.ApiException
import kotlinx.coroutines.*
import kotlinx.coroutines.sync.Semaphore
import kotlinx.coroutines.sync.withPermit

/**
 * Production [CinemaSource]: maps the Home's existing API (`/home`, `/search`, `/collections`, `/genres`, `/me/…`,
 * `/shows`, `/seasons`, `/episodes`, `/media`) onto the Cinema OS contract. Native port of the web adapter
 * `packages/frontend/src/cinema/data/helixSource.ts`. Everything it holds came from the signed-in member's
 * permission-filtered responses. It has no fixtures and never falls back to demonstration data: when the Home cannot be
 * reached [homeState] is Unreachable and [unavailableReason] says why. Fields the API does not carry (country, edition
 * names, quality before a title is opened) stay empty and the screens hide them.
 *
 * Reads are synchronous from what has been loaded; [version] changes whenever something arrives, so Compose readers
 * recompose. Loading runs on [scope] (main thread; the HTTP client suspends off it).
 */
class HelixCinemaSource(
    private val api: HelixApi,
    private val viewer: Member,
    private val scope: CoroutineScope,
) : CinemaSource {
    override val isDemo = false
    override val label = "Helix"

    private val titles = LinkedHashMap<String, CinemaTitle>()
    private val progress = HashMap<String, Progress>()
    private val detailed = HashSet<String>()
    private val detailing = HashSet<String>()
    private val epToShow = HashMap<String, String>()
    private var lanes: List<Lane> = emptyList()
    private var watch: List<String> = emptyList()
    private var hist: List<HistoryEntry> = emptyList()
    private var colls: List<CinemaCollection> = emptyList()
    private var genreList: List<String> = emptyList()
    private var libraryIds: List<String> = emptyList()
    private val queryResults = HashMap<LibraryQuery, List<String>>()
    private val queryInFlight = HashSet<LibraryQuery>()
    private var collectionsLoaded = false
    private var ver by mutableIntStateOf(0)
    private var state by mutableStateOf(HomeState.Loading)
    private var reason: String? = null
    private var generation = 0
    private var loadJob: Job? = null

    /** Wave VIII-Q: Helix Intelligence. Cards the Home returns are resolved into titles here, so every screen opens them like any other title. */
    override val intelligence: IntelligenceSource = HelixIntelligence(api) { cards ->
        val out = HashMap<String, String>()
        pool(cards.distinctBy { it.id }) { c -> titleIdFor(c)?.let { out[c.id] = it } }
        bump(); out
    }

    /** Wave XI-C..F: member cultural experiences. Cards resolve into titles the same way as intelligence results. */
    override val cultural: CulturalSource = HelixCultural(api) { cards ->
        val out = HashMap<String, String>()
        pool(cards.distinctBy { it.id }) { c -> titleIdFor(c)?.let { out[c.id] = it } }
        bump(); out
    }

    /** Wave IX: read-only Home health for administrators (phone and tablet). */
    override val administration: AdministrationSource = HelixAdministration(api)

    private fun bump() { ver++ }
    private fun media(url: String?) = api.media(url)

    init { load() }

    // ── mapping ────────────────────────────────────────────────────────────────────────────────────
    private fun cardToTitle(c: ItemCard): CinemaTitle = HelixMapping.cardToTitle(c, ::media)
    private fun remember(c: ItemCard): String {
        val n = cardToTitle(c); val t = titles[c.id]
        titles[c.id] = if (t == null) n else n.copy(director = t.director, cast = t.cast, quality = t.quality, audio = t.audio, seasons = t.seasons, genre = t.genre.ifBlank { n.genre })
        return c.id
    }

    /** The title a card belongs to: films and shows are themselves; an episode belongs to its show. */
    private suspend fun titleIdFor(c: ItemCard): String? {
        if (c.kind != "episode") { remember(c); HelixMapping.cardProgress(c.id, c)?.let { progress[c.id] = it }; return c.id }
        val showId = epToShow[c.id] ?: runCatching { api.episode(c.id).showId }.getOrNull()?.also { epToShow[c.id] = it } ?: return null
        if (showId !in titles) {
            val s = runCatching { api.show(showId) }.getOrNull() ?: return null
            titles[showId] = HelixMapping.showTitle(showId, s.title, s.year, s.overview, s.posterUrl, s.backdropUrl, c.runtimeSeconds, c.remote, ::media)
        }
        val ep = if (c.seasonNumber != null && c.episodeNumber != null) c.seasonNumber!! to c.episodeNumber!! else null
        val p = HelixMapping.cardProgress(showId, c, ep)
        if (p != null && (progress[showId] == null || progress[showId]!!.state == ThreadState.Watched)) progress[showId] = p
        return showId
    }

    private suspend fun <T> pool(items: List<T>, block: suspend (T) -> Unit) = coroutineScope {
        val gate = Semaphore(CONCURRENCY)
        items.map { x -> async { gate.withPermit { block(x) } } }.awaitAll()
    }

    // ── loading ────────────────────────────────────────────────────────────────────────────────────
    private fun load() {
        val gen = ++generation
        loadJob?.cancel()
        state = HomeState.Loading; reason = null; bump()
        loadJob = scope.launch {
            try { loadAll(gen) }
            catch (e: CancellationException) { throw e }
            catch (e: ApiException) { if (gen == generation) fail(e.message ?: "The Home did not answer.") }
            catch (e: Exception) { if (gen == generation) fail("The Home did not answer.") }
        }
    }

    private fun fail(why: String) { state = HomeState.Unreachable; reason = "Helix could not load your library. $why"; bump() }

    private suspend fun loadAll(gen: Int) {
        val feed = api.home()
        if (gen != generation) return
        val out = mutableListOf<Lane>()
        for (row in feed.rows) {
            val resolved = arrayOfNulls<String>(row.items.size)
            pool(row.items.withIndex().toList()) { (i, c) -> resolved[i] = titleIdFor(c) }
            val ids = resolved.filterNotNull().distinct()
            if (ids.isEmpty()) continue
            out += Lane(HelixMapping.laneId(row.kind, row.id), row.title, ids)
        }
        lanes = out; bump()
        coroutineScope {
            val wl = async { runCatching { api.watchlist() }.getOrNull() }
            val hi = async { runCatching { api.history() }.getOrNull() }
            val gs = async { runCatching { api.genres() }.getOrNull() }
            val lib = async { runCatching { api.search(kinds = listOf("movie", "show"), sort = "title", limit = PAGE) }.getOrNull() }
            wl.await()?.let { page -> watch = page.items.mapNotNull { titleIdFor(it) }.distinct() }
            hi.await()?.let { page ->
                hist = page.items.mapNotNull { c ->
                    val id = titleIdFor(c) ?: return@mapNotNull null
                    HistoryEntry(id, HelixMapping.relative(c.progress?.updatedAt ?: c.addedAt), if (c.kind == "episode" && c.seasonNumber != null) "S${c.seasonNumber} E${c.episodeNumber} · ${c.episodeTitle ?: c.title}" else null)
                }
            }
            gs.await()?.let { genreList = it.map { g -> g.genre }.filter { g -> g.isNotBlank() }.sorted() }
            val first = lib.await()
            if (first != null) {
                val ids = first.items.map(::remember).toMutableList()
                first.items.forEach { c -> HelixMapping.cardProgress(c.id, c)?.let { p -> if (c.id !in progress) progress[c.id] = p } }
                var offset = PAGE
                while (offset < minOf(first.total, INITIAL_LIBRARY)) {
                    val more = runCatching { api.search(kinds = listOf("movie", "show"), sort = "title", limit = PAGE, offset = offset) }.getOrNull() ?: break
                    ids += more.items.map(::remember); offset += PAGE
                }
                libraryIds = ids
            } else if (lanes.isEmpty()) throw ApiException.Protocol("The Home did not return the library.")
        }
        if (gen != generation) return
        state = if (libraryIds.isEmpty() && lanes.isEmpty()) HomeState.Empty else HomeState.Normal
        bump()
    }

    private suspend fun ensureDetailNow(id: String) {
        if (!detailed.add(id)) return
        val cur = titles[id] ?: return
        var next = cur
        runCatching { api.credits(id) }.getOrNull()?.let { cr ->
            next = next.copy(
                genre = cr.genres.firstOrNull() ?: next.genre,
                director = cr.people.filter { it.role == "director" }.joinToString(", ") { it.name },
                cast = cr.people.filter { it.role == "cast" }.take(8).map { Cast(it.name, it.character ?: "Cast") },
            )
        }
        if (cur.kind == TitleKind.Film) runCatching { api.item(id) }.getOrNull()?.let { d ->
            val v = d.versions.firstOrNull()
            next = next.copy(quality = v?.quality_label ?: v?.resolution_height?.let { "${it}p" } ?: "", audio = v?.audio_codec ?: "",
                runtimeMin = HelixMapping.minutes(d.runtime_seconds).takeIf { it > 0 } ?: next.runtimeMin)
        }
        if (cur.kind == TitleKind.Series) runCatching { api.show(id) }.getOrNull()?.let { show ->
            val seasons = show.seasons.sortedBy { it.seasonNumber }
            val lists = arrayOfNulls<List<Episode>>(seasons.size)
            pool(seasons.withIndex().toList()) { (i, s) ->
                val eps = runCatching { api.episodes(s.id) }.getOrNull() ?: return@pool
                lists[i] = eps.sortedBy { it.episodeNumber ?: 0 }.map { e -> epToShow[e.id] = id; HelixMapping.episode(e) }
            }
            next = next.copy(seasons = lists.filterNotNull().filter { it.isNotEmpty() })
            val all = next.seasons.flatten()
            if (all.isNotEmpty()) next = next.copy(runtimeMin = all.sumOf { it.runtimeMin } / all.size)
            HelixMapping.seriesProgress(id, all)?.let { progress[id] = it }
        }
        titles[id] = next
        bump()
    }

    // ── CinemaSource ───────────────────────────────────────────────────────────────────────────────
    // Every read goes through [ver], a snapshot state: a screen that reads a title recomposes when the Home's answer arrives.
    override fun titles() = ver.let { titles.values.toList() }
    override fun title(id: String) = ver.let { titles[id] }
    override fun library(q: LibraryQuery): List<CinemaTitle> {
        @Suppress("UNUSED_VARIABLE") val v = ver
        val key = q.copy(source = null)
        var out = queryResults[key]?.mapNotNull { titles[it] } ?: run {
            // Until the Home answers, filter what is already loaded. Nothing is invented.
            var o = libraryIds.mapNotNull { titles[it] }
            if (q.kind != LibraryKind.All) o = o.filter { (it.kind == TitleKind.Film) == (q.kind == LibraryKind.Film) }
            q.genre?.let { g -> o = o.filter { it.genre == g } }
            q.q?.takeIf { it.isNotBlank() }?.lowercase()?.let { n -> o = o.filter { listOf(it.title, it.genre, it.year.toString()).joinToString(" ").lowercase().contains(n) } }
            if (q.sort == LibrarySort.Year) o = o.sortedByDescending { it.year }
            o
        }
        q.source?.let { s -> out = out.filter { s in it.sources } }
        return out
    }
    override fun lanes() = ver.let { lanes }
    override fun progress(titleId: String) = ver.let { progress[titleId] }
    override fun continueWatching() = ver.let { lanes }.firstOrNull { it.id == "continue" }?.titleIds.orEmpty().mapNotNull { progress[it] }.filter { it.state != ThreadState.Watched }
    override fun history() = ver.let { hist }
    override fun watchlist() = ver.let { watch }
    override fun toggleWatchlist(titleId: String) {
        val on = titleId !in watch
        watch = if (on) listOf(titleId) + watch else watch - titleId; bump()
        scope.launch {
            val ok = try { api.setWatchlist(titleId, on); true } catch (e: CancellationException) { throw e } catch (e: Exception) { false }
            // The Home refused: show what it actually has.
            if (!ok) { watch = if (on) watch - titleId else listOf(titleId) + watch; bump() }
        }
    }
    override fun collections() = ver.let { colls }
    override fun homes(): List<Home> = listOf(Home(HOME_ID, "This Home", state != HomeState.Unreachable, if (viewer.role == "Owner") Permission.Own else Permission.Play, null, null, emptyList(), null, null))
    override fun members(): List<Member> = listOf(viewer.copy(me = true))
    override fun devices(): List<Device> = emptyList()
    override fun leases(): List<Lease> = emptyList()
    override fun genres() = ver.let { genreList }
    override fun version() = ver
    override fun homeState() = state
    override fun setHomeState(s: HomeState) { if (s == HomeState.Normal || s == HomeState.Loading) load() }
    override fun unavailableReason() = ver.let { reason }
    /** The Cinema title a playable media item belongs to: a film is itself, an episode belongs to its show. */
    fun titleIdForPlay(id: String): String? = if (id in titles) id else epToShow[id]
    override fun reload() = load()

    override fun ensureTitle(id: String) {
        val t = titles[id]
        // A series whose episodes did not arrive (loaded while the library was still being read, or the Home refused) is asked again.
        if (t != null) { if ((id !in detailed || (t.kind == TitleKind.Series && t.seasons.isEmpty())) && detailing.add(id)) scope.launch { try { detailed.remove(id); ensureDetailNow(id) } finally { detailing.remove(id) } }; return }
        scope.launch { if (loadTitleNow(id)) ensureDetailNow(id) }
    }

    private suspend fun loadTitleNow(id: String): Boolean {
        if (id in titles) return true
        val d = runCatching { api.item(id) }.getOrNull() ?: return false
        if (d.kind != "movie" && d.kind != "show") return false
        titles[id] = cardToTitle(ItemCard(id, d.kind, d.title, d.year, d.overview, runtimeSeconds = d.runtime_seconds, contentRating = d.content_rating, posterUrl = d.posterUrl, backdropUrl = d.backdropUrl))
        bump(); return true
    }

    /** A handed-off item may be an episode this television has not listed yet: ask the Home which series it belongs to. */
    override suspend fun titleForPlay(playId: String): String? {
        titleIdForPlay(playId)?.let { return it }
        val showId = runCatching { api.episode(playId).showId }.getOrNull()
        if (showId != null) { epToShow[playId] = showId; return showId.takeIf { loadTitleNow(it) }?.also { scope.launch { ensureDetailNow(it) } } }
        return playId.takeIf { loadTitleNow(it) }?.also { scope.launch { ensureDetailNow(it) } }
    }

    override fun ensureLibrary(q: LibraryQuery) {
        val key = q.copy(source = null)
        if (key in queryResults || !queryInFlight.add(key)) return
        scope.launch {
            try {
                val r = api.search(q = key.q?.takeIf { it.isNotBlank() }, kinds = when (key.kind) { LibraryKind.Film -> listOf("movie"); LibraryKind.Series -> listOf("show"); else -> listOf("movie", "show") },
                    genre = key.genre, sort = if (!key.q.isNullOrBlank()) "relevance" else when (key.sort) { LibrarySort.Year -> "year"; LibrarySort.Recent -> "added"; else -> "title" }, limit = PAGE)
                queryResults[key] = r.items.map(::remember); bump()
            } catch (e: CancellationException) { throw e } catch (_: Exception) { } finally { queryInFlight.remove(key) }
        }
    }

    override fun ensureCollections() {
        if (collectionsLoaded) return
        collectionsLoaded = true
        scope.launch {
            val list = runCatching { api.collections() }.getOrNull() ?: run { collectionsLoaded = false; return@launch }
            val out = java.util.Collections.synchronizedList(mutableListOf<CinemaCollection>())
            pool(list.take(40)) { c ->
                val d = runCatching { api.collection(c.id) }.getOrNull() ?: return@pool
                val ids = d.items.mapNotNull { titleIdFor(it) }.distinct()
                out += CinemaCollection(c.id, c.name, if (c.kind == "smart") "Smart" else "Manual", if (c.visibility == "household") "Household" else "Private",
                    c.description ?: if (c.kind == "smart") "Updates automatically" else "Chosen by hand", ids)
            }
            colls = out.sortedBy { it.title.lowercase() }; bump()
        }
    }

    /** After playback: the confirmed place from the Home, and Continue Watching membership that follows it. */
    override fun refreshProgress(id: String) {
        scope.launch {
            val t = titles[id] ?: return@launch
            if (t.kind == TitleKind.Series) { detailed.remove(id); progress.remove(id); ensureDetailNow(id) }
            else runCatching { api.watchState(id) }.onSuccess { ws -> HelixMapping.watchProgress(id, ws)?.let { progress[id] = it } ?: progress.remove(id) }
            val p = progress[id]; val inProgress = p != null && p.state != ThreadState.Watched
            val cont = lanes.firstOrNull { it.id == "continue" }
            lanes = when {
                inProgress && (cont == null || id !in cont.titleIds) -> listOf(Lane("continue", cont?.label ?: "Continue watching", listOf(id) + cont?.titleIds.orEmpty())) + lanes.filter { it.id != "continue" }
                !inProgress && cont != null && id in cont.titleIds -> lanes.map { if (it.id == "continue") it.copy(titleIds = it.titleIds - id) else it }.filter { it.titleIds.isNotEmpty() }
                else -> lanes
            }
            bump()
        }
    }

    companion object {
        const val HOME_ID = "home"
        private const val PAGE = 100
        private const val INITIAL_LIBRARY = 200
        private const val CONCURRENCY = 4
    }
}
