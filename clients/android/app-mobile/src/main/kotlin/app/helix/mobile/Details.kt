package app.helix.mobile

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.filled.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import androidx.lifecycle.ViewModelProvider
import androidx.lifecycle.viewmodel.compose.viewModel
import androidx.lifecycle.viewmodel.initializer
import androidx.lifecycle.viewmodel.viewModelFactory
import androidx.navigation.NavHostController
import app.helix.android.*
import app.helix.data.*
import app.helix.design.HelixA11y
import app.helix.design.HelixSpacing

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun DetailsScreen(nav: NavHostController, id: String, kind: String, onSessionEnded: () -> Unit, embedded: Boolean = false, onClose: (() -> Unit)? = null) {
    val app = androidx.compose.ui.platform.LocalContext.current.applicationContext as android.app.Application
    val vm: DetailsViewModel = viewModel(key = "details-$id", factory = viewModelFactory { initializer { DetailsViewModel(app, id, kind) } })
    val st by vm.state.collectAsState()
    Scaffold(containerColor = HelixPalette.Bg0, topBar = {
        TopAppBar(title = {}, navigationIcon = { IconButton({ if (embedded) onClose?.invoke() else nav.popBackStack() }, Modifier.sizeIn(minWidth = HelixA11y.MinTouchTargetDp.dp, minHeight = HelixA11y.MinTouchTargetDp.dp)) { Icon(if (embedded) Icons.Filled.Close else Icons.AutoMirrored.Filled.ArrowBack, if (embedded) "Close details" else "Back") } },
            colors = TopAppBarDefaults.topAppBarColors(containerColor = HelixPalette.Bg0))
    }) { pad ->
        Box(Modifier.padding(pad)) { LoadContent(st, vm::reload, onSessionEnded) { d -> DetailsBody(nav, vm, d, id) } }
    }
}

@Composable
private fun DetailsBody(nav: NavHostController, vm: DetailsViewModel, d: DetailsUi, id: String) {
    val title = d.card?.title ?: d.show?.title ?: ""
    val poster = d.card?.posterUrl ?: d.show?.posterUrl
    val overview = d.card?.overview ?: d.show?.overview
    LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(HelixSpacing.S4.dp), verticalArrangement = Arrangement.spacedBy(HelixSpacing.S4.dp)) {
        item {
            Row(horizontalArrangement = Arrangement.spacedBy(HelixSpacing.S4.dp)) {
                Artwork(vm.media(poster), "$title poster", Modifier.width(120.dp))
                Column(verticalArrangement = Arrangement.spacedBy(HelixSpacing.S2.dp)) {
                    Text(title, style = MaterialTheme.typography.headlineMedium)
                    val meta = listOfNotNull(d.card?.year ?: d.show?.year, d.card?.contentRating ?: d.show?.contentRating, d.card?.runtimeSeconds?.let { "${it / 60} min" }).joinToString(" · ")
                    if (meta.isNotBlank()) Text(meta, color = HelixPalette.Ink3, style = MaterialTheme.typography.bodyMedium)
                }
            }
        }
        val note = d.note
        if (note != null) item { Text(note, color = HelixPalette.Warn, style = MaterialTheme.typography.bodyMedium) }
        if (d.card != null) item { PlayActions(nav, vm, d, id) }
        item { OutlinedButton({ vm.toggleWatchlist() }, Modifier.heightIn(min = HelixA11y.MinTouchTargetDp.dp)) {
            Icon(if (d.onWatchlist) Icons.Filled.Check else Icons.Filled.Add, null); Spacer(Modifier.width(8.dp)); Text(if (d.onWatchlist) "On your watchlist" else "Add to watchlist") } }
        if (!overview.isNullOrBlank()) item { Text(overview, style = MaterialTheme.typography.bodyLarge, color = HelixPalette.Ink2) }
        val show = d.show
        if (show != null) {
            item {
                LazyRow(horizontalArrangement = Arrangement.spacedBy(HelixSpacing.S2.dp)) {
                    items(show.seasons, key = { it.id }) { s -> FilterChip(d.seasonId == s.id, { vm.selectSeason(s.id) }, { Text("Season ${s.seasonNumber}") }) }
                }
            }
            when (val e = d.episodes) {
                null -> item { Text("No episodes yet.", color = HelixPalette.Ink3) }
                Load.Loading -> item { LinearProgressIndicator(Modifier.fillMaxWidth()) }
                is Load.Failed -> item { Text(e.message, color = HelixPalette.Bad) }
                is Load.Ready -> items(e.value, key = { it.id }) { ep -> EpisodeRow(nav, vm, ep) }
            }
        }
    }
}

@Composable
private fun PlayActions(nav: NavHostController, vm: DetailsViewModel, d: DetailsUi, id: String) {
    val watch = d.watch
    val pos = watch?.takeIf { !it.completed && it.position_seconds >= 5.0 }?.position_seconds
    Column(verticalArrangement = Arrangement.spacedBy(HelixSpacing.S2.dp)) {
        Button({ nav.navigate(Routes.player(id, null)) }, enabled = d.canPlay, modifier = Modifier.fillMaxWidth().heightIn(min = 52.dp)) {
            Icon(Icons.Filled.PlayArrow, null); Spacer(Modifier.width(8.dp)); Text(if (pos != null) "Resume from ${formatTime((pos * 1000).toLong())}" else "Play")
        }
        Row(horizontalArrangement = Arrangement.spacedBy(HelixSpacing.S2.dp)) {
            if (pos != null) OutlinedButton({ nav.navigate(Routes.player(id, 0.0)) }, Modifier.weight(1f).heightIn(min = HelixA11y.MinTouchTargetDp.dp), enabled = d.canPlay) { Text("Restart") }
            val watched = watch?.completed == true
            OutlinedButton({ vm.setWatched(id, !watched, d.card?.runtimeSeconds?.toDouble() ?: watch?.duration_seconds) }, Modifier.weight(1f).heightIn(min = HelixA11y.MinTouchTargetDp.dp)) {
                Text(if (watched) "Mark unwatched" else "Mark watched")
            }
            if (watch != null && !watch.completed && watch.position_seconds > 0) OutlinedButton({ vm.setWatched(id, false, null) }, Modifier.weight(1f).heightIn(min = HelixA11y.MinTouchTargetDp.dp)) { Text("Clear progress") }
        }
    }
}

@Composable
private fun EpisodeRow(nav: NavHostController, vm: DetailsViewModel, ep: EpisodeInfo) {
    val ws = ep.watchState
    Card(colors = CardDefaults.cardColors(containerColor = HelixPalette.Bg2), onClick = { if (ep.hasPlayableFile) nav.navigate(Routes.player(ep.id, null)) }, enabled = ep.hasPlayableFile) {
        Row(Modifier.fillMaxWidth().padding(HelixSpacing.S3.dp).heightIn(min = HelixA11y.MinTouchTargetDp.dp), verticalAlignment = Alignment.CenterVertically) {
            Column(Modifier.weight(1f)) {
                Text("${ep.episodeNumber ?: "–"}. ${ep.episodeTitle ?: ep.title}", style = MaterialTheme.typography.titleMedium)
                val status = when { ws?.completed == true -> "Watched"; (ws?.position_seconds ?: 0.0) > 0 -> "In progress · ${formatTime(((ws?.position_seconds ?: 0.0) * 1000).toLong())}"; !ep.hasPlayableFile -> "Unavailable"; else -> null }
                if (status != null) Text(status, color = HelixPalette.Ink3, style = MaterialTheme.typography.bodySmall)
            }
            IconButton({ vm.setWatched(ep.id, ws?.completed != true, ws?.duration_seconds ?: ep.runtime?.toDouble()?.times(60)) }) {
                Icon(if (ws?.completed == true) Icons.Filled.CheckCircle else Icons.Filled.RadioButtonUnchecked, if (ws?.completed == true) "Mark unwatched" else "Mark watched")
            }
            if (ep.hasPlayableFile) Icon(Icons.Filled.PlayArrow, "Play")
        }
    }
}
