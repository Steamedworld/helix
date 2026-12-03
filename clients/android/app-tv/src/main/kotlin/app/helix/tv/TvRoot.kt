package app.helix.tv

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.layout.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import androidx.lifecycle.viewmodel.compose.viewModel
import androidx.navigation.NavHostController
import androidx.navigation.compose.*
import app.helix.android.*

object TvRoutes {
    const val Home = "home"; const val Library = "library"; const val Search = "search"; const val Account = "account"
    const val Details = "details/{id}/{kind}"; const val Player = "player/{id}?resume={resume}&cast={cast}"
    fun details(id: String, kind: String) = "details/$id/$kind"
    fun player(id: String, resume: Double? = null, cast: String? = null) = "player/$id?resume=${resume ?: -1.0}&cast=${cast ?: ""}"
}

@Composable
fun TvRoot() {
    val vm: AppViewModel = viewModel()
    // Cinema OS television entry (Find your Home, pairing code, Who's watching) over the same AppViewModel.
    val account = app.helix.cinema.helix.rememberHelixAccount()
    Surface(Modifier.fillMaxSize(), color = HelixPalette.Bg0) {
        when (val s = account.appState) {
            is AppState.Ready -> key(s.user.id) { TvMain(vm) }
            else -> app.helix.cinema.tv.TvEntry(account)
        }
    }
}

@Composable
private fun TvMain(app: AppViewModel) {
    val nav = rememberNavController()
    val ended = { app.signOut(); Unit }
    CastHost(nav)
    NavHost(nav, TvRoutes.Home) {
        composable(TvRoutes.Home) { TvHome(nav, ended) }
        composable(TvRoutes.Library) { TvLibrary(nav, ended) }
        composable(TvRoutes.Search) { TvSearch(nav) }
        composable(TvRoutes.Account) { TvAccount(nav, app) }
        composable(TvRoutes.Details) { e -> TvDetails(nav, e.arguments!!.getString("id")!!, e.arguments!!.getString("kind")!!, ended) }
        composable(TvRoutes.Player, arguments = listOf(androidx.navigation.navArgument("resume") { defaultValue = "-1.0" }, androidx.navigation.navArgument("cast") { defaultValue = "" })) { e ->
            TvPlayer(nav, e.arguments!!.getString("id")!!, e.arguments!!.getString("resume")!!.toDouble().takeIf { it >= 0 }, e.arguments!!.getString("cast")?.takeIf { it.isNotBlank() })
        }
    }
}

fun NavHostController.openItem(i: app.helix.data.ItemCard) = navigate(TvRoutes.details(i.id, i.kind))
