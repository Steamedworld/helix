package app.helix.cinema.phone

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.*
import androidx.compose.material.icons.filled.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.helix.cinema.*

sealed interface PhoneRoute {
    data object Launch : PhoneRoute
    data object Connect : PhoneRoute
    data object SignIn : PhoneRoute
    data object Members : PhoneRoute
    data object Devices : PhoneRoute
    data object TrustedHomes : PhoneRoute
    data object HomeHealth : PhoneRoute
    data object Ambient : PhoneRoute
    data class Explore(val query: String = "") : PhoneRoute
    data class Library(val tab: String = "all", val select: String? = null) : PhoneRoute
    data object Downloads : PhoneRoute
    data object You : PhoneRoute
    data object Settings : PhoneRoute
    /** Wave VIII-Q: Helix Intelligence. [focus] is `title:<id>`, `theme:<id>` or `creator:<name>`. */
    data class Constellation(val focus: String) : PhoneRoute
    data object Themes : PhoneRoute
    data object Curator : PhoneRoute
    data object Pathways : PhoneRoute
    data class Pathway(val id: String) : PhoneRoute
    data class CultureEntity(val id: String) : PhoneRoute
    /** [prefill] is a request handed over from Explore's search, shown in the box and never sent automatically. */
    data class Ask(val prefill: String = "") : PhoneRoute
    data class Detail(val id: String, val sheet: String? = null) : PhoneRoute
    /** [id] is the title; [play] the media item when it is not the title itself (an episode); [startSeconds] a place to start from. */
    data class Player(val id: String, val play: String? = null, val startSeconds: Double? = null, val ui: Boolean = true, val sheet: String? = null) : PhoneRoute
    data class Remote(val id: String, val play: String? = null) : PhoneRoute
}

/** Navigation only. Connectivity, downloads and playback belong to the platform contracts, never to navigation. */
class PhoneNav(start: PhoneRoute = PhoneRoute.Launch) {
    val stack = mutableStateListOf(start)
    val current: PhoneRoute get() = stack.last()
    fun push(r: PhoneRoute) { stack.add(r) }
    /** Switch top-level destination: the bottom bar replaces the stack, keeping a single entry. */
    fun top(r: PhoneRoute) { stack.clear(); stack.add(r) }
    fun back(): Boolean = if (stack.size > 1) { stack.removeAt(stack.size - 1); true } else false
    fun replace(r: PhoneRoute) { stack[stack.size - 1] = r }
}

val LocalSource = staticCompositionLocalOf<CinemaSource> { error("CinemaSource not provided") }
val LocalNav = staticCompositionLocalOf<PhoneNav> { error("PhoneNav not provided") }
/** Screening asks the host to rotate; the debug activity maps this to requestedOrientation. */
val LocalLandscapeRequest = staticCompositionLocalOf<(Boolean) -> Unit> { {} }
val LocalTopInset = compositionLocalOf { 0.dp }

private data class Tab(val key: String, val label: String, val icon: ImageVector, val route: PhoneRoute)
private val TABS = listOf(
    Tab("home", "HOME", Icons.Outlined.Movie, PhoneRoute.Ambient), Tab("explore", "EXPLORE", Icons.Outlined.Explore, PhoneRoute.Explore()),
    Tab("library", "LIBRARY", Icons.Outlined.LibraryBooks, PhoneRoute.Library()), Tab("offline", "OFFLINE", Icons.Outlined.FileDownload, PhoneRoute.Downloads),
    Tab("you", "YOU", Icons.Outlined.PersonOutline, PhoneRoute.You),
)
internal fun navTabs() = TABS.map { listOf(it.key, it.label, it.icon, it.route) }.map { Quad(it[0] as String, it[1] as String, it[2] as ImageVector, it[3] as PhoneRoute) }
internal data class Quad(val key: String, val label: String, val icon: ImageVector, val route: PhoneRoute)
private fun tabOf(r: PhoneRoute) = when (r) {
    is PhoneRoute.Ambient -> "home"; is PhoneRoute.Explore, is PhoneRoute.Themes, is PhoneRoute.Curator, is PhoneRoute.Ask, is PhoneRoute.Constellation, is PhoneRoute.Pathways, is PhoneRoute.Pathway, is PhoneRoute.CultureEntity -> "explore"; is PhoneRoute.Library -> "library"
    is PhoneRoute.Downloads -> "offline"; is PhoneRoute.You, is PhoneRoute.Devices, is PhoneRoute.TrustedHomes, is PhoneRoute.HomeHealth -> "you"; else -> null
}

/**
 * Phone and tablet shell. Adaptive by window width: bottom bar below 900dp (compact and medium); 80dp rail from 900dp (expanded) except on the immersive Ambient screen, which carries its own top navigation. Owner-directed change from the earlier 600dp rail breakpoint.
 * [statusBarOverride] lets screenshot tests stand in for the system status bar inset.
 */
@Composable
fun PhoneApp(source: CinemaSource, nav: PhoneNav = remember { PhoneNav() }, modifier: Modifier = Modifier, statusBarOverride: Dp? = null) {
    val topInset = statusBarOverride ?: WindowInsets.statusBars.asPaddingValues().calculateTopPadding()
    @Suppress("UNUSED_VARIABLE") val v = source.version() // read so toggles recompose
    var tick by remember { mutableIntStateOf(0) }
    // Back steps out of detail screens, then returns from any other top-level tab to Home before leaving the app.
    val offHome = nav.current.let { tabOf(it) != null && it !is PhoneRoute.Ambient }
    BackHandler(nav.stack.size > 1 || offHome) { if (nav.stack.size > 1) nav.back() else nav.top(PhoneRoute.Ambient) }
    // What the Home says Helix Intelligence can do right now; off until it answers and in review builds.
    val caps by produceState(IntelCaps.OFF, source, source.homeState()) {
        value = if (source.homeState() == HomeState.Normal) (source.intelligence.capabilities() as? Intel.Ok)?.value ?: IntelCaps.OFF else IntelCaps.OFF
    }
    CompositionLocalProvider(LocalSource provides source, LocalNav provides nav, LocalTopInset provides topInset, LocalIntelCaps provides caps) {
        BoxWithConstraints(modifier.fillMaxSize().background(Cos.Bg)) {
            val wide = maxWidth >= 600.dp
            val expanded = maxWidth >= 900.dp
            val r = nav.current
            val tab = tabOf(r)
            val chrome = tab != null
            Row(Modifier.fillMaxSize()) {
                if (chrome && expanded && r !is PhoneRoute.Ambient) NavRail(tab!!, nav, topInset)
                Box(Modifier.weight(1f).fillMaxHeight()) {
                    Column(Modifier.fillMaxSize()) {
                        Box(Modifier.weight(1f).fillMaxWidth()) { Route(r, wide, tick) { tick++ } }
                        if (chrome && !expanded) BottomBar(tab!!, nav)
                    }
                }
            }
            // Scrolling content must stay legible under the system status bar: a scrim sized by the real inset.
            if (topInset > 0.dp && r !is PhoneRoute.Player && r !is PhoneRoute.Remote) {
                Box(Modifier.align(Alignment.TopCenter).fillMaxWidth().height(topInset + 8.dp).background(androidx.compose.ui.graphics.Brush.verticalGradient(0f to Cos.Bg.copy(alpha = .92f), .75f to Cos.Bg.copy(alpha = .6f), 1f to androidx.compose.ui.graphics.Color.Transparent)))
            }
        }
    }
}

/**
 * Entry only: Launch, Connect, Sign in and the member list, driven by [account]. For hosts whose main screens are
 * shown elsewhere once a member is ready.
 */
@Composable
fun PhoneEntry(account: CinemaAccount, modifier: Modifier = Modifier, statusBarOverride: Dp? = null) {
    val nav = remember { PhoneNav(PhoneRoute.Launch) }
    FollowAccount(nav, account)
    val topInset = statusBarOverride ?: WindowInsets.statusBars.asPaddingValues().calculateTopPadding()
    BackHandler(nav.stack.size > 1) { nav.back() }
    CompositionLocalProvider(LocalAccount provides account, LocalNav provides nav, LocalTopInset provides topInset) {
        Box(modifier.fillMaxSize().background(Cos.Bg)) {
            when (nav.current) {
                PhoneRoute.Connect -> ConnectScreen()
                PhoneRoute.SignIn -> SignInScreen()
                PhoneRoute.Members -> MembersScreen()
                else -> LaunchScreen()
            }
        }
    }
}

@Composable
private fun BottomBar(sel: String, nav: PhoneNav) {
    Row(Modifier.fillMaxWidth().background(Cos.Bg).drawBehind { drawRect(Cos.Line, Offset.Zero, Size(size.width, 1.dp.toPx())) }
        .navigationBarsPadding().height(66.dp), verticalAlignment = Alignment.CenterVertically) {
        TABS.forEach { t -> NavItem(t, t.key == sel, Modifier.weight(1f).fillMaxHeight(), vertical = true) { nav.top(t.route) } }
    }
}

@Composable
private fun NavRail(sel: String, nav: PhoneNav, topInset: Dp) {
    Column(Modifier.width(80.dp).fillMaxHeight().background(Cos.Bg).drawBehind { drawRect(Cos.Line, Offset(size.width - 1.dp.toPx(), 0f), Size(1.dp.toPx(), size.height)) }
        .padding(top = topInset + 14.dp, bottom = 14.dp), horizontalAlignment = Alignment.CenterHorizontally) {
        ThreadMark(.55f, Modifier.padding(bottom = 18.dp))
        TABS.forEach { t -> NavItem(t, t.key == sel, Modifier.fillMaxWidth().height(64.dp), vertical = true) { nav.top(t.route) } }
    }
}

@Composable
private fun NavItem(t: Tab, on: Boolean, modifier: Modifier, vertical: Boolean, onClick: () -> Unit) {
    Column(modifier.clickable(role = Role.Tab, onClick = onClick).semantics { selected = on }.drawBehind {
        if (on) drawRect(Cos.Accent, Offset(size.width / 2 - 14.dp.toPx(), 0f), Size(28.dp.toPx(), 2.dp.toPx()))
    }, horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.Center) {
        Glyph(t.icon, 24.dp, if (on) Cos.Text else Cos.Muted)
        CosText(t.label, CosType.label.copy(fontSize = 10.sp, letterSpacing = .6.sp, color = if (on) Cos.Text else Cos.Muted, fontWeight = if (on) FontWeight.Bold else FontWeight.SemiBold), Modifier.padding(top = 4.dp))
    }
}

@Composable
private fun Route(r: PhoneRoute, wide: Boolean, tick: Int, bump: () -> Unit) {
    val nav = LocalNav.current
    when (r) {
        is PhoneRoute.Launch -> LaunchScreen()
        is PhoneRoute.Connect -> ConnectScreen()
        is PhoneRoute.SignIn -> SignInScreen()
        is PhoneRoute.Members -> MembersScreen()
        is PhoneRoute.Ambient -> AmbientScreen(wide)
        is PhoneRoute.Explore -> ExploreScreen(r.query, wide)
        is PhoneRoute.Library -> LibraryScreen(r.tab, wide, r.select)
        is PhoneRoute.Detail -> DetailScreen(r, wide)
        is PhoneRoute.Downloads -> DownloadsScreen(wide)
        is PhoneRoute.You -> YouScreen(wide)
        is PhoneRoute.Settings -> SettingsScreen(wide)
        is PhoneRoute.Constellation -> ConstellationScreen(r, wide)
        is PhoneRoute.Themes -> ThemesScreen(wide)
        is PhoneRoute.Curator -> CuratorScreen(wide)
        is PhoneRoute.Pathways -> PathwaysScreen(wide)
        is PhoneRoute.Pathway -> PathwayScreen(r, wide)
        is PhoneRoute.CultureEntity -> CultureEntityScreen(r, wide)
        is PhoneRoute.Ask -> AskScreen(wide, r.prefill)
        is PhoneRoute.Devices -> ConnectScreen(wide)
        is PhoneRoute.TrustedHomes -> TrustedHomesScreen(wide)
        is PhoneRoute.HomeHealth -> HomeHealthScreen(wide)
        is PhoneRoute.Player -> PlayerScreen(r, wide)
        is PhoneRoute.Remote -> RemoteScreen(r, wide)
    }
}
