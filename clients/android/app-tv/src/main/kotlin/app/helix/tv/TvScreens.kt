package app.helix.tv

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.grid.items as gridItems
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.ExperimentalComposeUiApi
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.focusRestorer
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import androidx.lifecycle.viewmodel.compose.viewModel
import androidx.navigation.NavHostController
import app.helix.android.*
import app.helix.data.ItemCard
import app.helix.design.HelixSpacing

private val PAD = HelixSpacing.S8.dp

@Composable
private fun TopBar(nav: NavHostController, current: String) {
    Row(Modifier.fillMaxWidth().padding(horizontal = PAD, vertical = HelixSpacing.S4.dp), horizontalArrangement = Arrangement.spacedBy(HelixSpacing.S3.dp)) {
        Text("Helix", style = MaterialTheme.typography.displayLarge, modifier = Modifier.padding(end = HelixSpacing.S6.dp))
        listOf(TvRoutes.Home to "Home", TvRoutes.Library to "Library", TvRoutes.Search to "Search", TvRoutes.Account to "Account").forEach { (r, l) ->
            TvButton(l, { if (r != current) nav.navigate(r) { popUpTo(TvRoutes.Home); launchSingleTop = true } }, primary = r == current)
        }
    }
}

@OptIn(ExperimentalComposeUiApi::class)
@Composable
fun Shelf(title: String, items: List<ItemCard>, screen: String, media: (String?) -> String?, nav: NavHostController) {
    Column {
        Text(title, style = MaterialTheme.typography.titleLarge, modifier = Modifier.padding(horizontal = PAD).semantics { heading() })
        Spacer(Modifier.height(HelixSpacing.S3.dp))
        // focusRestorer: re-entering a row lands on the item last focused in it, so D-pad up/down never loses place.
        LazyRow(Modifier.focusRestorer(), contentPadding = PaddingValues(horizontal = PAD), horizontalArrangement = Arrangement.spacedBy(HelixSpacing.S4.dp)) {
            items(items, key = { it.id }) { TvCard(it, screen, media, { nav.openItem(it) }) }
        }
    }
}

@Composable
fun TvHome(nav: NavHostController, onSessionEnded: () -> Unit) {
    val vm: HomeViewModel = viewModel(); val feed by vm.feed.collectAsState()
    Column(Modifier.fillMaxSize()) {
        TopBar(nav, TvRoutes.Home)
        LoadContent(feed, vm::refresh, onSessionEnded) { f ->
            val rows = f.rows.filter { it.items.isNotEmpty() }
            if (rows.isEmpty()) MessageView("Nothing here yet", "Once your Home has media shared with you, it appears here.")
            else LazyColumn(contentPadding = PaddingValues(bottom = PAD), verticalArrangement = Arrangement.spacedBy(HelixSpacing.S6.dp)) {
                items(rows, key = { it.id }) { Shelf(it.title, it.items, "home-${it.id}", vm::media, nav) }
            }
        }
    }
}

@Composable
fun TvLibrary(nav: NavHostController, onSessionEnded: () -> Unit) {
    val vm: BrowseViewModel = viewModel(); val state by vm.state.collectAsState()
    val media = remember { { u: String? -> Helix.container.api()?.media(u) } }
    Column(Modifier.fillMaxSize()) {
        TopBar(nav, TvRoutes.Library)
        LoadContent(state, vm::retry, onSessionEnded) { s ->
            Row(Modifier.padding(horizontal = PAD), horizontalArrangement = Arrangement.spacedBy(HelixSpacing.S3.dp)) {
                TvButton("All", { vm.selectKind(null) }, primary = s.kind == null)
                TvButton("Movies", { vm.selectKind("movie") }, primary = s.kind == "movie")
                TvButton("Series", { vm.selectKind("show") }, primary = s.kind == "show")
            }
            Spacer(Modifier.height(HelixSpacing.S4.dp))
            if (s.items.isEmpty()) MessageView("No matches", "Try a different filter.")
            else androidx.compose.foundation.lazy.grid.LazyVerticalGrid(androidx.compose.foundation.lazy.grid.GridCells.Adaptive(180.dp), contentPadding = PaddingValues(PAD),
                horizontalArrangement = Arrangement.spacedBy(HelixSpacing.S4.dp), verticalArrangement = Arrangement.spacedBy(HelixSpacing.S4.dp)) {
                gridItems(s.items, key = { it.id }) { TvCard(it, "library", media, { nav.openItem(it) }) }
                if (s.items.size < s.total) item { LaunchedEffect(s.items.size) { vm.loadMore() } }
            }
        }
    }
}

@Composable
fun TvSearch(nav: NavHostController) {
    val vm: SearchViewModel = viewModel(); val ui by vm.ui.collectAsState()
    val media = remember { { u: String? -> Helix.container.api()?.media(u) } }
    Column(Modifier.fillMaxSize()) {
        TopBar(nav, TvRoutes.Search)
        OutlinedTextField(ui.query, { q -> vm.set { it.copy(query = q) } }, label = { Text("Search your library") }, singleLine = true, modifier = Modifier.padding(horizontal = PAD).width(560.dp))
        Spacer(Modifier.height(HelixSpacing.S4.dp))
        when (val r = ui.results) {
            null -> MessageView("Search", "Find movies and series by title.")
            Load.Loading -> LoadingView()
            is Load.Failed -> MessageView("Search failed", r.message)
            is Load.Ready -> if (r.value.isEmpty()) MessageView("No results", "Nothing matches “${ui.query}”.")
            else androidx.compose.foundation.lazy.grid.LazyVerticalGrid(androidx.compose.foundation.lazy.grid.GridCells.Adaptive(180.dp), contentPadding = PaddingValues(PAD),
                horizontalArrangement = Arrangement.spacedBy(HelixSpacing.S4.dp), verticalArrangement = Arrangement.spacedBy(HelixSpacing.S4.dp)) {
                gridItems(r.value, key = { it.id }) { TvCard(it, "search", media, { nav.openItem(it) }) }
            }
        }
    }
}

@Composable
fun TvAccount(nav: NavHostController, app: AppViewModel) {
    val vm: YouViewModel = viewModel(); val devices by vm.devices.collectAsState()
    val ready = (app.state.collectAsState().value as? AppState.Ready)
    Column(Modifier.fillMaxSize()) {
        TopBar(nav, TvRoutes.Account)
        Column(Modifier.padding(horizontal = PAD), verticalArrangement = Arrangement.spacedBy(HelixSpacing.S4.dp)) {
            Text(ready?.user?.displayName ?: "", style = MaterialTheme.typography.displayLarge)
            Row(horizontalArrangement = Arrangement.spacedBy(HelixSpacing.S3.dp)) {
                TvButton("Switch member", { app.addMember() }); TvButton("Sign out", { app.signOut() }); TvButton("Disconnect from this Home", { app.forgetHome() })
            }
            run {
                val prefs = remember { Helix.container.castPrefs() }
                var on by remember { mutableStateOf(prefs.enabled) }; var auto by remember { mutableStateOf(prefs.autoAccept) }
                Text("Play from my other devices", style = MaterialTheme.typography.titleLarge)
                Row(horizontalArrangement = Arrangement.spacedBy(HelixSpacing.S3.dp)) {
                    TvButton(if (on) "On: this TV can receive playback" else "Off: tap to let my phone play here", { on = !on; prefs.enabled = on; if (!on) { auto = false; prefs.autoAccept = false } })
                    if (on) TvButton(if (auto) "Starts automatically" else "Ask me first", { auto = !auto; prefs.autoAccept = auto })
                }
            }
            Text("Signed-in devices", style = MaterialTheme.typography.titleLarge)
            when (val d = devices) {
                Load.Loading -> LinearProgressIndicator()
                is Load.Failed -> Text(d.message, color = HelixPalette.Bad)
                is Load.Ready -> d.value.forEach { Text(it.deviceName + if (it.current) " (this TV)" else "", style = MaterialTheme.typography.bodyLarge) }
            }
        }
    }
}
