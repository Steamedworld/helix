package app.helix.android

import android.app.Application
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.helix.auth.AuthState
import app.helix.data.*
import app.helix.model.HelixUser
import app.helix.network.ApiException
import kotlinx.coroutines.*
import kotlinx.coroutines.flow.*

/** One loadable value: used by every screen so loading, empty and error look the same everywhere. */
sealed interface Load<out T> {
    data object Loading : Load<Nothing>
    data class Ready<T>(val value: T) : Load<T>
    data class Failed(val message: String, val sessionEnded: Boolean = false, val offline: Boolean = false) : Load<Nothing>
}

fun Throwable.toFailed(): Load.Failed = when (this) {
    is ApiException.SessionEnded -> Load.Failed("Your session has ended. Please sign in again.", sessionEnded = true)
    is ApiException.Offline, is ApiException.Timeout -> Load.Failed(message ?: "Can't reach your Home.", offline = true)
    is ApiException -> Load.Failed(message ?: "Something went wrong.")
    else -> Load.Failed("Something went wrong.")
}

sealed interface PairingUi {
    data object Idle : PairingUi
    data object Starting : PairingUi
    data class Showing(val code: String, val expiresAt: Long) : PairingUi
    data class Ended(val message: String) : PairingUi
}

sealed interface AppState {
    data object Booting : AppState
    data object NeedsHome : AppState
    data class NeedsSignIn(val homeUrl: String, val members: List<HelixUser>, val notice: String? = null) : AppState
    data class Ready(val user: HelixUser, val homeUrl: String) : AppState
}

/** Onboarding, session restore and sign-out. The only place that decides which top-level screen is shown. */
class AppViewModel(app: Application) : AndroidViewModel(app) {
    private val c get() = Helix.container
    private val _state = MutableStateFlow<AppState>(AppState.Booting)
    val state: StateFlow<AppState> = _state
    private val _busy = MutableStateFlow(false); val busy: StateFlow<Boolean> = _busy
    private val _error = MutableStateFlow<String?>(null); val error: StateFlow<String?> = _error
    private var watcher: Job? = null

    init {
        viewModelScope.launch { restore() }
        // Every way of becoming a member (restore, sign-in, switch, TV pairing) rebinds offline data to that member,
        // and leaving removes it from view, so one member never sees another's downloads.
        viewModelScope.launch { state.collect { if (it is AppState.Ready) c.offline.start() else c.offline.hide() } }
    }

    private suspend fun restore() {
        val m = c.manager() ?: run { _state.value = AppState.NeedsHome; return }
        val s = m.restore()
        _state.value = if (s is AuthState.SignedIn) AppState.Ready(s.user, s.homeUrl) else AppState.NeedsSignIn(m.baseUrl.toString(), m.members())
        watch()
    }

    private fun watch() {
        watcher?.cancel()
        val m = c.manager() ?: return
        watcher = viewModelScope.launch {
            m.state.collect { s ->
                if (s is AuthState.SessionEnded) _state.value = AppState.NeedsSignIn(m.baseUrl.toString(), m.members(), "Your session ended. Please sign in again.")
            }
        }
    }

    fun connect(address: String) = viewModelScope.launch {
        _busy.value = true; _error.value = null
        try {
            val url = c.parseAddress(address)
            val probe = app.helix.auth.SessionManager(url, c.store)
            probe.capabilities()                       // proves it is a compatible Helix Home before saving anything
            c.homeUrl = url.toString()
            val m = c.manager()!!; m.restore()
            _state.value = AppState.NeedsSignIn(url.toString(), m.members()); watch()
        } catch (e: ApiException) { _error.value = e.message } catch (e: Exception) { _error.value = "Couldn't connect." }
        _busy.value = false
    }

    fun signIn(username: String, password: String) = viewModelScope.launch {
        val m = c.manager() ?: return@launch
        _busy.value = true; _error.value = null
        try { val u = m.signIn(username.trim(), password, c.deviceInfo()); _state.value = AppState.Ready(u, m.baseUrl.toString()); watch() }
        catch (e: ApiException) { _error.value = e.message } catch (e: Exception) { _error.value = "Couldn't sign in." }
        _busy.value = false
    }

    fun switchMember(userId: String) = viewModelScope.launch {
        val m = c.manager() ?: return@launch
        if (m.switchTo(userId)) (m.state.value as? AuthState.SignedIn)?.let { _state.value = AppState.Ready(it.user, it.homeUrl) }
    }

    /** Back to the sign-in screen to add or pick another household member, keeping everyone's sessions. */
    fun addMember() = viewModelScope.launch {
        val m = c.manager() ?: return@launch
        _state.value = AppState.NeedsSignIn(m.baseUrl.toString(), m.members())
    }

    fun signOut() = viewModelScope.launch {
        val uid = (c.manager()?.state?.value as? AuthState.SignedIn)?.user?.id
        c.manager()?.logout(); c.offline.onSignOut(uid); restore()
    }
    fun forgetHome() = viewModelScope.launch { val uid = (c.manager()?.state?.value as? AuthState.SignedIn)?.user?.id; c.manager()?.logout(); c.offline.onSignOut(uid); c.store.clear(); c.homeUrl = null; _state.value = AppState.NeedsHome }
    fun clearError() { _error.value = null }

    private val _pairing = MutableStateFlow<PairingUi>(PairingUi.Idle); val pairing: StateFlow<PairingUi> = _pairing
    private var pairingJob: Job? = null

    /** TV sign-in: show a short code, wait for a household member to approve it on their phone or the web. */
    fun startPairing() {
        pairingJob?.cancel()
        pairingJob = viewModelScope.launch {
            val m = c.manager() ?: return@launch
            _pairing.value = PairingUi.Starting
            try {
                val ticket = m.startPairing(c.deviceInfo())
                _pairing.value = PairingUi.Showing(ticket.code, ticket.expiresAt)
                when (val out = m.awaitPairing(ticket)) {
                    is app.helix.model.PairingOutcome.Paired -> { _state.value = AppState.Ready(out.user, m.baseUrl.toString()); _pairing.value = PairingUi.Idle; watch() }
                    app.helix.model.PairingOutcome.Denied -> _pairing.value = PairingUi.Ended("That sign-in was declined.")
                    app.helix.model.PairingOutcome.Expired -> _pairing.value = PairingUi.Ended("The code expired.")
                }
            } catch (e: CancellationException) { throw e }
            catch (e: ApiException) { _pairing.value = PairingUi.Ended(e.message ?: "Couldn't start pairing.") }
            catch (e: Exception) { _pairing.value = PairingUi.Ended("Couldn't start pairing.") }
        }
    }
    fun cancelPairing() { pairingJob?.cancel(); _pairing.value = PairingUi.Idle }
}

private fun <T> ViewModel.loading(scope: CoroutineScope, state: MutableStateFlow<Load<T>>, block: suspend () -> T) {
    scope.launch { state.value = Load.Loading; state.value = try { Load.Ready(block()) } catch (e: Throwable) { if (e is CancellationException) throw e; e.toFailed() } }
}

class HomeViewModel(app: Application) : AndroidViewModel(app) {
    val feed = MutableStateFlow<Load<HomeFeed>>(Load.Loading)
    init { refresh() }
    fun refresh() = loading(viewModelScope, feed) { Helix.container.api()!!.home() }
    /** Returning to the screen: update progress without blanking it. A failure leaves what is shown. */
    fun refreshQuietly() { if (feed.value is Load.Ready) viewModelScope.launch { runCatching { Helix.container.api()!!.home() }.onSuccess { feed.value = Load.Ready(it) } } }
    fun media(url: String?) = Helix.container.api()?.media(url)
}

data class BrowseState(val libraries: List<LibraryInfo> = emptyList(), val libraryId: String? = null, val kind: String? = null, val sort: String = "title", val items: List<ItemCard> = emptyList(), val total: Int = 0, val loadingMore: Boolean = false)

class BrowseViewModel(app: Application) : AndroidViewModel(app) {
    val state = MutableStateFlow<Load<BrowseState>>(Load.Loading)
    private val api get() = Helix.container.api()!!
    init { viewModelScope.launch { state.value = try { val libs = api.libraries(); Load.Ready(page(BrowseState(libraries = libs), reset = true)) } catch (e: Throwable) { if (e is CancellationException) throw e; e.toFailed() } } }

    private suspend fun page(s: BrowseState, reset: Boolean): BrowseState {
        val offset = if (reset) 0 else s.items.size
        val kinds = s.kind?.let { listOf(it) } ?: listOf("movie", "show")
        val r = api.search(kinds = kinds, libraryId = s.libraryId, sort = s.sort, limit = 60, offset = offset)
        return s.copy(items = if (reset) r.items else s.items + r.items, total = r.total, loadingMore = false)
    }
    private fun update(f: (BrowseState) -> BrowseState, reset: Boolean = true) {
        val cur = (state.value as? Load.Ready)?.value ?: return
        viewModelScope.launch { state.value = try { Load.Ready(page(f(cur), reset)) } catch (e: Throwable) { if (e is CancellationException) throw e; e.toFailed() } }
    }
    fun selectLibrary(id: String?) = update({ it.copy(libraryId = id) })
    fun selectKind(kind: String?) = update({ it.copy(kind = kind) })
    fun selectSort(sort: String) = update({ it.copy(sort = sort) })
    fun loadMore() { val s = (state.value as? Load.Ready)?.value ?: return; if (s.loadingMore || s.items.size >= s.total) return
        state.value = Load.Ready(s.copy(loadingMore = true)); update({ it }, reset = false) }
    fun retry() = update({ it }) .also { if (state.value is Load.Failed) viewModelScope.launch { state.value = Load.Loading; state.value = try { val libs = api.libraries(); Load.Ready(page(BrowseState(libraries = libs), true)) } catch (e: Throwable) { if (e is CancellationException) throw e; e.toFailed() } } }
}

data class SearchUi(val query: String = "", val kind: String? = null, val unwatched: Boolean = false, val results: Load<List<ItemCard>>? = null)

@OptIn(FlowPreview::class)
class SearchViewModel(app: Application) : AndroidViewModel(app) {
    val ui = MutableStateFlow(SearchUi())
    private val inputs = MutableStateFlow(SearchUi())
    init {
        viewModelScope.launch {
            inputs.debounce(300).distinctUntilChanged().collectLatest { q ->
                if (q.query.isBlank()) { ui.value = q.copy(results = null); return@collectLatest }
                ui.value = q.copy(results = Load.Loading)
                ui.value = q.copy(results = try { Load.Ready(Helix.container.api()!!.search(q = q.query, kinds = q.kind?.let { listOf(it) } ?: listOf("movie", "show"), unwatched = q.unwatched).items) } catch (e: Throwable) { if (e is CancellationException) throw e; e.toFailed() })
            }
        }
    }
    fun set(f: (SearchUi) -> SearchUi) { val n = f(ui.value); ui.value = n; inputs.value = n.copy(results = null) }
}

data class DetailsUi(
    val card: ItemCard?, val show: ShowDetail?, val seasonId: String?, val episodes: Load<List<EpisodeInfo>>?,
    val onWatchlist: Boolean, val watch: WatchState?, val canPlay: Boolean, val note: String? = null,
)

class DetailsViewModel(app: Application, private val itemId: String, private val kind: String) : AndroidViewModel(app) {
    val state = MutableStateFlow<Load<DetailsUi>>(Load.Loading)
    private val api get() = Helix.container.api()!!
    init { reload() }

    fun reload() { viewModelScope.launch {
        state.value = Load.Loading
        state.value = try {
            if (kind == "show") {
                val s = api.show(itemId); val first = s.seasons.minByOrNull { it.seasonNumber }
                val eps = first?.let { Load.Ready(api.episodes(it.id)) }
                Load.Ready(DetailsUi(null, s, first?.id, eps, api.onWatchlist(itemId), null, eps?.value?.any { it.hasPlayableFile } == true))
            } else {
                val d = api.item(itemId)
                val card = ItemCard(d.id, d.kind, d.title, d.year, d.overview, runtimeSeconds = d.runtime_seconds, contentRating = d.content_rating, posterUrl = d.posterUrl, backdropUrl = d.backdropUrl)
                val sources = runCatching { api.sources(itemId) }.getOrNull()
                val playable = sources?.copies?.any { it.state == "ready" } ?: true
                val watch = api.watchState(itemId)?.also { Helix.container.offline.noteHome(itemId, it) }
                Load.Ready(DetailsUi(card, null, null, null, api.onWatchlist(itemId), watch, playable,
                    note = if (!playable) "No copy of this title is available right now." else null))
            }
        } catch (e: Throwable) { if (e is CancellationException) throw e; e.toFailed() }
    } }

    private fun ready() = (state.value as? Load.Ready)?.value

    /** Returning from playback: fetch only this title's progress (or this season's) and keep the screen as it is. */
    fun refreshProgress() { val cur = ready() ?: return; viewModelScope.launch {
        runCatching {
            if (kind == "show") cur.seasonId?.let { id -> val eps = api.episodes(id); ready()?.takeIf { it.seasonId == id }?.let { state.value = Load.Ready(it.copy(episodes = Load.Ready(eps))) } }
            else { val w = api.watchState(itemId); w?.let { Helix.container.offline.noteHome(itemId, it) }; ready()?.let { state.value = Load.Ready(it.copy(watch = w)) } }
        }
    } }
    fun selectSeason(id: String) { val cur = ready() ?: return; viewModelScope.launch {
        state.value = Load.Ready(cur.copy(seasonId = id, episodes = Load.Loading))
        state.value = Load.Ready(cur.copy(seasonId = id, episodes = try { Load.Ready(api.episodes(id)) } catch (e: Throwable) { if (e is CancellationException) throw e; e.toFailed() }))
    } }
    fun toggleWatchlist() { val cur = ready() ?: return; val want = !cur.onWatchlist
        state.value = Load.Ready(cur.copy(onWatchlist = want))
        viewModelScope.launch { try { api.setWatchlist(itemId, want) } catch (e: Throwable) { if (e is CancellationException) throw e; state.value = Load.Ready(cur.copy(note = "Couldn't update your watchlist.")) } } }
    /** Mark watched / unwatched for this member only. */
    fun setWatched(id: String, watched: Boolean, durationSeconds: Double?) = viewModelScope.launch {
        try {
            if (watched) api.saveProgress(id, durationSeconds ?: 0.0, durationSeconds, completed = true) else { api.removeFromHistory(id) }
            if (id == itemId) reload() else ready()?.seasonId?.let { selectSeason(it) }
        } catch (e: Throwable) { if (e is CancellationException) throw e; ready()?.let { state.value = Load.Ready(it.copy(note = "Couldn't update that.")) } }
    }
    fun media(url: String?) = api.media(url)
}

data class YouUi(val watchlist: Load<List<ItemCard>>, val history: Load<List<ItemCard>>)

class YouViewModel(app: Application) : AndroidViewModel(app) {
    val ui = MutableStateFlow(YouUi(Load.Loading, Load.Loading))
    val devices = MutableStateFlow<Load<List<app.helix.model.DeviceSessionView>>>(Load.Loading)
    private val api get() = Helix.container.api()!!
    init { refresh() }
    fun refresh() { viewModelScope.launch {
        ui.value = YouUi(
            try { Load.Ready(api.watchlist().items) } catch (e: Throwable) { if (e is CancellationException) throw e; e.toFailed() },
            try { Load.Ready(api.history().items) } catch (e: Throwable) { if (e is CancellationException) throw e; e.toFailed() })
        devices.value = try { Load.Ready(Helix.container.manager()!!.listDevices()) } catch (e: Throwable) { if (e is CancellationException) throw e; e.toFailed() }
    } }
    fun removeFromHistory(id: String) = viewModelScope.launch { runCatching { api.removeFromHistory(id) }; refresh() }
    fun revokeDevice(id: String) = viewModelScope.launch { runCatching { Helix.container.manager()!!.revokeDevice(id) }; refresh() }
    fun media(url: String?) = api.media(url)
}
