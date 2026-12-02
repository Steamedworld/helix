package app.helix.cinema.tv

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.runtime.*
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
    data object Pair : TvRoute
    data object Members : TvRoute
    data object Home : TvRoute
    data object Explore : TvRoute
    data class Library(val filter: String = "all") : TvRoute
    data object Collections : TvRoute
    data object Search : TvRoute
    data class Detail(val id: String) : TvRoute
    data object Settings : TvRoute
    data class Player(val id: String) : TvRoute
}
enum class TvDialog { Conflict, Unreachable, Interruption, Handoff }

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
        }
    }
}

@Composable
private fun TvRouteHost(nav: TvNav) {
    val r = nav.current
    when (r) {
        is TvRoute.Launch -> TvLaunch()
        is TvRoute.Pair -> TvPairing()
        is TvRoute.Members -> TvMembers()
        is TvRoute.Home -> TvRows("home")
        is TvRoute.Explore -> TvRows("explore")
        is TvRoute.Library -> TvLibrary(r.filter)
        is TvRoute.Collections -> TvRows("collections")
        is TvRoute.Search -> TvSearch()
        is TvRoute.Detail -> TvDetail(r.id)
        is TvRoute.Settings -> TvSettings()
        is TvRoute.Player -> TvPlayer(r.id)
    }
    nav.dialog?.let { TvDialogHost(it) }
}

/** Request focus once when a screen appears. */
@Composable fun Modifier.initialFocus(enabled: Boolean = true, key: Any? = Unit): Modifier {
    val fr = remember { FocusRequester() }
    LaunchedEffect(key) { if (enabled) runCatching { fr.requestFocus() } }
    return this.focusRequester(fr)
}
