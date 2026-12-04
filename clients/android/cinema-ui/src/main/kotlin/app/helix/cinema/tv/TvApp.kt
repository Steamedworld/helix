package app.helix.cinema.tv

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.runtime.*
import kotlinx.coroutines.launch
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.dp
import app.helix.cinema.*

sealed interface TvRoute {
    data object Launch : TvRoute
    data object ConnectHome : TvRoute
    data object Pair : TvRoute
    data object PasswordSignIn : TvRoute
    data object Members : TvRoute
    data object Home : TvRoute
    data object Explore : TvRoute
    data class Library(val filter: String = "all") : TvRoute
    data object Collections : TvRoute
    data object Search : TvRoute
    data class Detail(val id: String) : TvRoute
    data object Settings : TvRoute
    /** [play] is the media item when it is not the title itself (an episode); [startSeconds] a place to start from. */
    data class Player(val id: String, val play: String? = null, val startSeconds: Double? = null) : TvRoute
}

/** A decision the television asks for. Each action closes the dialog after it runs. [attention] draws it as a warning. */
data class TvDialog(val kick: String, val title: String, val body: String, val actions: List<Pair<String, () -> Unit>>, val attention: Boolean = true)

class TvNav(start: TvRoute = TvRoute.Launch, dialog: TvDialog? = null) {
    val stack = mutableStateListOf(start)
    var dialog by mutableStateOf(dialog)
    var query by mutableStateOf("")
    /** Last focused item per screen: restored when you come back (the D-pad contract). */
    val memory = mutableStateMapOf<String, String>()
    val current: TvRoute get() = stack.last()
    fun push(r: TvRoute) { stack.add(r) }
    fun top(r: TvRoute) { stack.clear(); stack.add(r) }
    fun back(): Boolean = if (dialog != null) { dialog = null; true } else if (stack.size > 1) { stack.removeAt(stack.size - 1); true } else false
}

val LocalTvSource = staticCompositionLocalOf<CinemaSource> { error("CinemaSource not provided") }
val LocalTvNav = staticCompositionLocalOf<TvNav> { error("TvNav not provided") }

/** Cinema OS television. Lays out on a 1920x1080 design canvas, scaled to the actual screen. */
@Composable
fun TvApp(source: CinemaSource, nav: TvNav = remember { TvNav() }, modifier: Modifier = Modifier) {
    @Suppress("UNUSED_VARIABLE") val v = source.version()
    BoxWithConstraints(modifier.fillMaxSize().background(Cos.Bg)) {
        val px = with(LocalDensity.current) { constraints.maxWidth.toFloat() }
        val d = Density(px / 1920f, 1f)
        CompositionLocalProvider(LocalDensity provides d, LocalTvSource provides source, LocalTvNav provides nav) {
            BackHandler(nav.dialog != null || nav.stack.size > 1) { nav.back() }
            Box(Modifier.width(1920.dp).height(1080.dp)) { TvRouteHost(nav) }
            LocalConnect.current?.let { c -> if (c.receiving != null) TvIncoming(c, nav, source) }
        }
    }
}

/**
 * Requests from the member's other devices (Helix Connect). Nothing plays until the viewer accepts on screen, unless
 * they chose automatic play on this television. Dismissing the request with Back declines it.
 */
@Composable
private fun TvIncoming(connect: CinemaConnect, nav: TvNav, source: CinemaSource) {
    connect.Listen()
    val scope = rememberCoroutineScope()
    val inc = connect.incoming
    var shown by remember { mutableStateOf<TvDialog?>(null) }
    fun play(a: IncomingHandoff) { scope.launch {
        val id = source.titleForPlay(a.playId) ?: a.playId
        nav.push(TvRoute.Player(id, play = a.playId, startSeconds = a.startSeconds))
    } }
    LaunchedEffect(inc?.id) {
        val i = inc ?: return@LaunchedEffect
        if (i.automatic) { connect.answer(true)?.let(::play); return@LaunchedEffect }
        val from = i.from
        val d = TvDialog("HELIX CONNECT · ${from.uppercase()}", "$from wants to play ${i.title.ifBlank { "a title" }} here",
            "It will start where it stopped there, at ${app.helix.cinema.phone.clockMs((i.startSeconds * 1000).toLong())}. Nothing changes on this television until you accept.",
            listOf("Play here" to { connect.answer(true)?.let(::play); Unit }, "Not now" to { connect.answer(false); Unit }), attention = false)
        shown = d; nav.dialog = d
    }
    // Back (or anything else) closed the request without an answer: that is a decline.
    LaunchedEffect(nav.dialog) { val d = shown; if (d != null && nav.dialog != d) { shown = null; if (connect.incoming != null) connect.answer(false) } }
}

@Composable
private fun TvRouteHost(nav: TvNav) {
    val r = nav.current
    when (r) {
        is TvRoute.Launch -> TvLaunch()
        is TvRoute.ConnectHome -> TvConnectHome()
        is TvRoute.Pair -> TvPairing()
        is TvRoute.PasswordSignIn -> TvPasswordSignIn()
        is TvRoute.Members -> TvMembers()
        is TvRoute.Home -> TvRows("home")
        is TvRoute.Explore -> TvRows("explore")
        is TvRoute.Library -> TvLibrary(r.filter)
        is TvRoute.Collections -> TvRows("collections")
        is TvRoute.Search -> TvSearch()
        is TvRoute.Detail -> TvDetail(r.id)
        is TvRoute.Settings -> TvSettings()
        is TvRoute.Player -> TvPlayer(r)
    }
    nav.dialog?.let { TvDialogHost(it) }
}

/**
 * Keeps the television's entry routes in step with the account (see the phone's FollowAccount). A television signs
 * in by code, so a Home without an active member shows the member list, or the pairing code when nobody is here yet.
 */
@Composable
fun FollowTvAccount(nav: TvNav, account: CinemaAccount) {
    val entry = account.entry
    LaunchedEffect(entry) {
        val inEntry = nav.current.let { it is TvRoute.Launch || it is TvRoute.ConnectHome || it is TvRoute.Pair || it is TvRoute.PasswordSignIn || it is TvRoute.Members }
        when (entry) {
            EntryState.Starting -> if (nav.current !is TvRoute.Launch) nav.top(TvRoute.Launch)
            EntryState.NeedsHome -> nav.top(TvRoute.ConnectHome)
            is EntryState.NeedsSignIn -> nav.top(if (entry.members.isEmpty()) TvRoute.Pair else TvRoute.Members)
            is EntryState.Ready -> if (inEntry) nav.top(TvRoute.Home)
        }
    }
}

/** Television entry only, on the 1920x1080 design canvas, for hosts whose main screens are shown elsewhere. */
@Composable
fun TvEntry(account: CinemaAccount, modifier: Modifier = Modifier) {
    val nav = remember { TvNav(TvRoute.Launch) }
    FollowTvAccount(nav, account)
    BoxWithConstraints(modifier.fillMaxSize().background(Cos.Bg)) {
        val px = with(LocalDensity.current) { constraints.maxWidth.toFloat() }
        CompositionLocalProvider(LocalDensity provides Density(px / 1920f, 1f), LocalAccount provides account, LocalTvNav provides nav) {
            BackHandler(nav.stack.size > 1) { nav.back() }
            Box(Modifier.width(1920.dp).height(1080.dp)) {
                when (nav.current) {
                    TvRoute.ConnectHome -> TvConnectHome()
                    TvRoute.Pair -> TvPairing()
                    TvRoute.PasswordSignIn -> TvPasswordSignIn()
                    TvRoute.Members -> TvMembers()
                    else -> TvLaunch()
                }
            }
        }
    }
}

/** Request focus once when a screen appears. */
@Composable fun Modifier.initialFocus(enabled: Boolean = true, key: Any? = Unit): Modifier {
    val fr = remember { FocusRequester() }
    LaunchedEffect(key) { if (enabled) runCatching { fr.requestFocus() } }
    return this.focusRequester(fr)
}
