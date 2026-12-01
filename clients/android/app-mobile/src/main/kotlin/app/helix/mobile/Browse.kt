package app.helix.mobile

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.grid.*
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import androidx.lifecycle.viewmodel.compose.viewModel
import androidx.navigation.NavHostController
import app.helix.android.*
import app.helix.design.HelixSpacing

@Composable
fun HomeScreen(nav: NavHostController, onSessionEnded: () -> Unit) {
    val vm: HomeViewModel = viewModel()
    val feed by vm.feed.collectAsState()
    androidx.lifecycle.compose.LifecycleEventEffect(androidx.lifecycle.Lifecycle.Event.ON_RESUME) { vm.refreshQuietly() }
    LoadContent(feed, vm::refresh, onSessionEnded) { f ->
        val rows = f.rows.filter { it.items.isNotEmpty() }
        if (rows.isEmpty()) MessageView("Nothing here yet", "Once your Home has media shared with you, it appears here.")
        else LazyColumn(Modifier.fillMaxSize().statusBarsPadding(), contentPadding = PaddingValues(vertical = HelixSpacing.S4.dp), verticalArrangement = Arrangement.spacedBy(HelixSpacing.S6.dp)) {
            item { Text("Helix", style = MaterialTheme.typography.displayLarge, modifier = Modifier.padding(horizontal = HelixSpacing.S4.dp)) }
            items(rows, key = { it.id }) { row ->
                Column {
                    Text(row.title, style = MaterialTheme.typography.titleLarge, modifier = Modifier.padding(horizontal = HelixSpacing.S4.dp).semantics { heading() })
                    Spacer(Modifier.height(HelixSpacing.S3.dp))
                    LazyRow(contentPadding = PaddingValues(horizontal = HelixSpacing.S4.dp), horizontalArrangement = Arrangement.spacedBy(HelixSpacing.S3.dp)) {
                        items(row.items, key = { it.id }) { PosterCard(it, vm::media, { nav.openItem(it) }) }
                    }
                }
            }
        }
    }
}

private val SORTS = listOf("title" to "A–Z", "added" to "Recently added", "year" to "Year")

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun BrowseScreen(nav: NavHostController, layout: app.helix.design.LayoutSpec, onSessionEnded: () -> Unit) {
    val vm: BrowseViewModel = viewModel()
    val state by vm.state.collectAsState()
    val media = remember { { u: String? -> Helix.container.api()?.media(u) } }
    // Master-detail on wide windows. The selection survives rotation and resize (rememberSaveable).
    var selected by androidx.compose.runtime.saveable.rememberSaveable { mutableStateOf<String?>(null) }
    val selKind = androidx.compose.runtime.saveable.rememberSaveable { mutableStateOf("movie") }
    Row(Modifier.fillMaxSize()) {
    Box(Modifier.weight(1f)) {
    LoadContent(state, vm::retry, onSessionEnded) { s ->
        Column(Modifier.fillMaxSize().statusBarsPadding()) {
            Text("Library", style = MaterialTheme.typography.displayLarge, modifier = Modifier.padding(HelixSpacing.S4.dp))
            LazyRow(contentPadding = PaddingValues(horizontal = HelixSpacing.S4.dp), horizontalArrangement = Arrangement.spacedBy(HelixSpacing.S2.dp)) {
                item { FilterChip(s.libraryId == null, { vm.selectLibrary(null) }, { Text("All") }) }
                items(s.libraries, key = { it.id }) { l -> FilterChip(s.libraryId == l.id, { vm.selectLibrary(l.id) }, { Text(l.name) }) }
            }
            LazyRow(contentPadding = PaddingValues(HelixSpacing.S4.dp), horizontalArrangement = Arrangement.spacedBy(HelixSpacing.S2.dp)) {
                item { FilterChip(s.kind == null, { vm.selectKind(null) }, { Text("All") }) }
                item { FilterChip(s.kind == "movie", { vm.selectKind("movie") }, { Text("Movies") }) }
                item { FilterChip(s.kind == "show", { vm.selectKind("show") }, { Text("Series") }) }
                SORTS.forEach { (k, label) -> item { FilterChip(s.sort == k, { vm.selectSort(k) }, { Text("Sort: $label") }) } }
            }
            if (s.items.isEmpty()) MessageView("No matches", "Try a different filter.")
            else LazyVerticalGrid(GridCells.Adaptive(layout.gridMinDp.dp), contentPadding = PaddingValues(HelixSpacing.S4.dp),
                horizontalArrangement = Arrangement.spacedBy(HelixSpacing.S3.dp), verticalArrangement = Arrangement.spacedBy(HelixSpacing.S4.dp), modifier = Modifier.fillMaxSize()) {
                items(s.items, key = { it.id }) { it2 -> PosterCard(it2, media, { if (layout.masterDetail) { selected = it2.id; selKind.value = it2.kind } else nav.openItem(it2) }, width = layout.gridMinDp.dp) }
                if (s.items.size < s.total) item(span = { GridItemSpan(maxLineSpan) }) { LaunchedEffect(s.items.size) { vm.loadMore() }; Box(Modifier.fillMaxWidth().padding(8.dp)) { LinearProgressIndicator(Modifier.fillMaxWidth()) } }
            }
        }
    }
    }
    val sel = selected
    if (layout.masterDetail && sel != null) {
        Box(Modifier.width((layout.detailPaneDp ?: 420).dp).fillMaxHeight().background(HelixPalette.Bg1)) {
            DetailsScreen(nav, sel, selKind.value, onSessionEnded, embedded = true, onClose = { selected = null })
        }
    }
    }
}

@Composable
fun SearchScreen(nav: NavHostController) {
    val vm: SearchViewModel = viewModel()
    val ui by vm.ui.collectAsState()
    val media = remember { { u: String? -> Helix.container.api()?.media(u) } }
    Column(Modifier.fillMaxSize().statusBarsPadding().padding(HelixSpacing.S4.dp)) {
        OutlinedTextField(ui.query, { q -> vm.set { it.copy(query = q) } }, label = { Text("Search your library") }, singleLine = true, modifier = Modifier.fillMaxWidth())
        Spacer(Modifier.height(HelixSpacing.S2.dp))
        LazyRow(horizontalArrangement = Arrangement.spacedBy(HelixSpacing.S2.dp)) {
            item { FilterChip(ui.kind == null, { vm.set { it.copy(kind = null) } }, { Text("All") }) }
            item { FilterChip(ui.kind == "movie", { vm.set { it.copy(kind = "movie") } }, { Text("Movies") }) }
            item { FilterChip(ui.kind == "show", { vm.set { it.copy(kind = "show") } }, { Text("Series") }) }
            item { FilterChip(ui.unwatched, { vm.set { it.copy(unwatched = !it.unwatched) } }, { Text("Unwatched") }) }
        }
        when (val r = ui.results) {
            null -> MessageView("Search", "Find movies and series by title.")
            Load.Loading -> LoadingView()
            is Load.Failed -> MessageView(if (r.offline) "Can't reach your Home" else "Search failed", r.message, "Try again", { vm.set { it } })
            is Load.Ready -> if (r.value.isEmpty()) MessageView("No results", "Nothing matches “${ui.query}”.")
            else LazyVerticalGrid(GridCells.Adaptive(116.dp), contentPadding = PaddingValues(vertical = HelixSpacing.S4.dp),
                horizontalArrangement = Arrangement.spacedBy(HelixSpacing.S3.dp), verticalArrangement = Arrangement.spacedBy(HelixSpacing.S4.dp)) {
                items(r.value, key = { it.id }) { it2 -> PosterCard(it2, media, { nav.openItem(it2) }, width = 116.dp) }
            }
        }
    }
}
