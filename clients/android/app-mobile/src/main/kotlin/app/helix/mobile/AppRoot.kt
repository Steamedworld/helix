package app.helix.mobile

import androidx.compose.foundation.layout.*
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.lifecycle.viewmodel.compose.viewModel
import androidx.navigation.NavHostController
import androidx.navigation.compose.*
import app.helix.android.*
import app.helix.design.AdaptiveLayout
import app.helix.design.NavStyle

/** Destinations. IDs travel in routes; credentials never do. */
object Routes {
    const val Home = "home"; const val Library = "library"; const val Search = "search"; const val You = "you"
    const val Downloads = "downloads"; const val Details = "details/{id}/{kind}"; const val Player = "player/{id}?resume={resume}"
    fun details(id: String, kind: String) = "details/$id/$kind"
    fun player(id: String, resume: Double? = null) = "player/$id?resume=${resume ?: -1.0}"
}

@Composable
fun AppRoot(activity: MainActivity) {
    val vm: AppViewModel = viewModel()
    // Cinema OS entry (Find your Home, Sign in, Who's watching) over the same AppViewModel and native session.
    val account = app.helix.cinema.helix.rememberHelixAccount()
    when (val s = account.appState) {
        is AppState.Ready -> MainNav(vm, s, activity)
        else -> app.helix.cinema.phone.PhoneEntry(account)
    }
}

private data class Tab(val route: String, val label: String, val icon: androidx.compose.ui.graphics.vector.ImageVector)
private val tabs = listOf(Tab(Routes.Home, "Home", Icons.Filled.Home), Tab(Routes.Library, "Library", Icons.Filled.VideoLibrary),
    Tab(Routes.Search, "Search", Icons.Filled.Search), Tab(Routes.You, "You", Icons.Filled.Person))

@Composable
private fun MainNav(vm: AppViewModel, ready: AppState.Ready, activity: MainActivity) {
    val nav = rememberNavController()
    val backStack by nav.currentBackStackEntryAsState()
    val route = backStack?.destination?.route
    val showBars = route in tabs.map { it.route }
    val layout = AdaptiveLayout.spec(androidx.compose.ui.platform.LocalConfiguration.current.screenWidthDp)
    // A different household member gets fresh screens: nothing from the previous member is kept.
    key(ready.user.id) {
        Scaffold(
            containerColor = HelixPalette.Bg0,
            bottomBar = {
                if (showBars && layout.nav == NavStyle.BottomBar) NavigationBar(containerColor = HelixPalette.Bg1) {
                    tabs.forEach { t ->
                        NavigationBarItem(selected = route == t.route, onClick = { nav.navigate(t.route) { popUpTo(Routes.Home) { saveState = true }; launchSingleTop = true; restoreState = true } },
                            icon = { Icon(t.icon, contentDescription = null) }, label = { Text(t.label) },
                            colors = NavigationBarItemDefaults.colors(selectedIconColor = HelixPalette.AccentInk, indicatorColor = HelixPalette.Accent, selectedTextColor = HelixPalette.Accent))
                    }
                }
            },
        ) { pad ->
            Row(Modifier.padding(pad).consumeWindowInsets(pad)) {
            if (showBars && layout.nav == NavStyle.Rail) NavigationRail(containerColor = HelixPalette.Bg1) {
                tabs.forEach { t ->
                    NavigationRailItem(selected = route == t.route, onClick = { nav.navigate(t.route) { popUpTo(Routes.Home) { saveState = true }; launchSingleTop = true; restoreState = true } },
                        icon = { Icon(t.icon, contentDescription = null) }, label = { Text(t.label) },
                        colors = NavigationRailItemDefaults.colors(selectedIconColor = HelixPalette.AccentInk, indicatorColor = HelixPalette.Accent, selectedTextColor = HelixPalette.Accent))
                }
            }
            NavHost(nav, Routes.Home, Modifier.weight(1f)) {
                composable(Routes.Home) { HomeScreen(nav, onSessionEnded = { vm.signOut() }) }
                composable(Routes.Library) { BrowseScreen(nav, layout, onSessionEnded = { vm.signOut() }) }
                composable(Routes.Search) { SearchScreen(nav) }
                composable(Routes.You) { YouScreen(nav, vm, ready) }
                composable(Routes.Downloads) { DownloadsScreen(nav) }
                composable(Routes.Details) { e -> DetailsScreen(nav, e.arguments!!.getString("id")!!, e.arguments!!.getString("kind")!!, onSessionEnded = { vm.signOut() }) }
                composable(Routes.Player, arguments = listOf(androidx.navigation.navArgument("resume") { defaultValue = "-1.0" })) { e ->
                    val resume = e.arguments!!.getString("resume")!!.toDouble().takeIf { it >= 0 }
                    PlayerScreen(nav, e.arguments!!.getString("id")!!, resume, activity)
                }
            }
            }
        }
    }
}

fun NavHostController.openItem(i: app.helix.data.ItemCard) = navigate(Routes.details(i.id, i.kind))
