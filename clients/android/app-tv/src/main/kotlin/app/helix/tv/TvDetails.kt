package app.helix.tv

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.ExperimentalComposeUiApi
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.focusRestorer
import androidx.compose.ui.unit.dp
import androidx.lifecycle.viewmodel.compose.viewModel
import androidx.lifecycle.viewmodel.initializer
import androidx.lifecycle.viewmodel.viewModelFactory
import androidx.navigation.NavHostController
import app.helix.android.*
import app.helix.data.EpisodeInfo
import app.helix.design.HelixSpacing

@OptIn(ExperimentalComposeUiApi::class)
@Composable
fun TvDetails(nav: NavHostController, id: String, kind: String, onSessionEnded: () -> Unit) {
    val app = androidx.compose.ui.platform.LocalContext.current.applicationContext as android.app.Application
    val vm: DetailsViewModel = viewModel(key = "tv-details-$id", factory = viewModelFactory { initializer { DetailsViewModel(app, id, kind) } })
    val st by vm.state.collectAsState()
    LoadContent(st, vm::reload, onSessionEnded) { d ->
        val title = d.card?.title ?: d.show?.title ?: ""
        val overview = d.card?.overview ?: d.show?.overview
        val watch = d.watch
        val pos = watch?.takeIf { !it.completed && it.position_seconds >= 5.0 }?.position_seconds
        LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(HelixSpacing.S8.dp), verticalArrangement = Arrangement.spacedBy(HelixSpacing.S4.dp)) {
            item {
                Row(horizontalArrangement = Arrangement.spacedBy(HelixSpacing.S6.dp)) {
                    Artwork(vm.media(d.card?.posterUrl ?: d.show?.posterUrl), "$title poster", Modifier.width(220.dp))
                    Column(verticalArrangement = Arrangement.spacedBy(HelixSpacing.S3.dp)) {
                        Text(title, style = MaterialTheme.typography.displayLarge)
                        if (!overview.isNullOrBlank()) Text(overview, style = MaterialTheme.typography.bodyLarge, color = HelixPalette.Ink2, maxLines = 6)
                        d.note?.let { Text(it, color = HelixPalette.Warn) }
                        Row(horizontalArrangement = Arrangement.spacedBy(HelixSpacing.S3.dp)) {
                            if (d.card != null && d.canPlay) TvButton(if (pos != null) "Resume ${formatTime((pos * 1000).toLong())}" else "Play", { nav.navigate(TvRoutes.player(id, null)) }, initialFocus = true, primary = true)
                            if (d.card != null && pos != null && d.canPlay) TvButton("Restart", { nav.navigate(TvRoutes.player(id, 0.0)) })
                            TvButton(if (d.onWatchlist) "On watchlist" else "Add to watchlist", { vm.toggleWatchlist() }, initialFocus = d.card == null)
                            if (d.card != null) TvButton(if (watch?.completed == true) "Mark unwatched" else "Mark watched", { vm.setWatched(id, watch?.completed != true, d.card?.runtimeSeconds?.toDouble() ?: watch?.duration_seconds) })
                        }
                    }
                }
            }
            val show = d.show
            if (show != null) {
                item { LazyRow(Modifier.focusRestorer(), horizontalArrangement = Arrangement.spacedBy(HelixSpacing.S3.dp)) { items(show.seasons, key = { it.id }) { s -> TvButton("Season ${s.seasonNumber}", { vm.selectSeason(s.id) }, primary = d.seasonId == s.id) } } }
                when (val e = d.episodes) {
                    null -> item { Text("No episodes yet.", color = HelixPalette.Ink3) }
                    Load.Loading -> item { LinearProgressIndicator(Modifier.fillMaxWidth()) }
                    is Load.Failed -> item { Text(e.message, color = HelixPalette.Bad) }
                    is Load.Ready -> items(e.value, key = { it.id }) { ep -> EpisodeRow(nav, ep) }
                }
            }
        }
    }
}

@Composable
private fun EpisodeRow(nav: NavHostController, ep: EpisodeInfo) {
    val ws = ep.watchState
    Focusable({ if (ep.hasPlayableFile) nav.navigate(TvRoutes.player(ep.id, null)) }, Modifier.fillMaxWidth(), screen = "episodes", id = ep.id) {
        Row(Modifier.fillMaxWidth().padding(HelixSpacing.S4.dp), verticalAlignment = Alignment.CenterVertically) {
            Column(Modifier.weight(1f)) {
                Text("${ep.episodeNumber ?: "–"}. ${ep.episodeTitle ?: ep.title}", style = MaterialTheme.typography.titleMedium)
                val status = when { ws?.completed == true -> "Watched"; (ws?.position_seconds ?: 0.0) > 0 -> "In progress · ${formatTime(((ws?.position_seconds ?: 0.0) * 1000).toLong())}"; !ep.hasPlayableFile -> "Unavailable"; else -> null }
                if (status != null) Text(status, color = HelixPalette.Ink3, style = MaterialTheme.typography.bodyMedium)
            }
        }
    }
}
