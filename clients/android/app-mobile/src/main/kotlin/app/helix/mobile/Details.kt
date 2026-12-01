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
import kotlinx.coroutines.launch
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
    androidx.lifecycle.compose.LifecycleEventEffect(androidx.lifecycle.Lifecycle.Event.ON_RESUME) { vm.refreshProgress() }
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
        if (d.card != null && d.show == null) item { DownloadControl(id, title) }
        if (d.card != null && d.show == null) item { CastControl(id, d.watch?.takeIf { !it.completed }?.position_seconds ?: 0.0) }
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

/** Download / downloaded / progress for one title. Download permission is the Home owner's decision; refusals are explained. */
@Composable
private fun DownloadControl(id: String, title: String) {
    val hub = Helix.container.offline
    val items by hub.items.collectAsState()
    val rec = items.firstOrNull { it.mediaItemId == id }
    var choosing by remember { mutableStateOf(false) }
    val askNotifications = androidx.activity.compose.rememberLauncherForActivityResult(androidx.activity.result.contract.ActivityResultContracts.RequestPermission()) { choosing = true }
    val context = androidx.compose.ui.platform.LocalContext.current
    if (choosing) QualityDialog(id, hub, onPick = { q -> choosing = false; hub.quality = q; hub.download(id, title, q) }, onDismiss = { choosing = false })
    Column(verticalArrangement = Arrangement.spacedBy(HelixSpacing.S2.dp)) {
        when {
            rec == null -> OutlinedButton({
                // Asked at the moment it matters; downloading works either way, only the progress notification needs it.
                if (android.os.Build.VERSION.SDK_INT >= 33 && context.checkSelfPermission(android.Manifest.permission.POST_NOTIFICATIONS) != android.content.pm.PackageManager.PERMISSION_GRANTED)
                    askNotifications.launch(android.Manifest.permission.POST_NOTIFICATIONS) else choosing = true
            }, Modifier.heightIn(min = HelixA11y.MinTouchTargetDp.dp)) { Icon(Icons.Filled.Download, null); Spacer(Modifier.width(8.dp)); Text("Download to watch offline") }
            rec.status == app.helix.offline.DownloadStatus.COMPLETED -> Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Icon(Icons.Filled.DownloadDone, null, tint = HelixPalette.Ok); Text(if (hub.expired(id)) "Downloaded · reconnect to renew" else "Downloaded · plays without a connection", color = HelixPalette.Ink2)
                TextButton({ hub.remove(rec.localId) }) { Text("Remove") }
            }
            else -> DownloadStatusRow(rec, hub)
        }
    }
}

private val FALLBACK_QUALITIES = listOf(app.helix.offline.QualityOption("original", "Original"))

/** Quality choice with the Home's own size estimates. Tiers the Home cannot make are shown with the reason. */
@Composable
private fun QualityDialog(id: String, hub: OfflineHub, onPick: (String) -> Unit, onDismiss: () -> Unit) {
    var offers by remember { mutableStateOf<Pair<List<app.helix.offline.QualityOption>, app.helix.offline.DownloadEstimate?>?>(null) }
    LaunchedEffect(id) { offers = hub.offers(id) }
    AlertDialog(onDismissRequest = onDismiss, title = { Text("Download quality") }, confirmButton = { TextButton(onDismiss) { Text("Cancel") } }, text = {
        val o = offers
        if (o == null) LinearProgressIndicator(Modifier.fillMaxWidth())
        else Column {
            o.first.ifEmpty { FALLBACK_QUALITIES }.forEach { q ->
                val tier = o.second?.tiers?.firstOrNull { it.id == q.id }
                val size = tier?.actualBytes ?: tier?.estimatedBytes
                val label = q.label.ifBlank { q.id.replaceFirstChar { c -> c.uppercase() } }
                val detail = listOfNotNull(size?.let { (if (tier?.actualBytes == null && q.id != "original") "about " else "") + it.mb() }, q.maxHeight?.let { "up to ${it}p" }, q.note.takeIf { !q.available && it.isNotBlank() }).joinToString(" · ")
                TextButton({ onPick(q.id) }, enabled = q.available, modifier = Modifier.heightIn(min = HelixA11y.MinTouchTargetDp.dp)) {
                    Text(label + (if (q.id == hub.quality) " (last used)" else "") + if (detail.isBlank()) "" else " · $detail")
                }
            }
        }
    })
}

@Composable
internal fun DownloadStatusRow(rec: app.helix.offline.DownloadRecord, hub: OfflineHub) {
    val s = rec.status
    Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
        Text("${rec.title} · " + statusText(rec), color = if (s == app.helix.offline.DownloadStatus.FAILED) HelixPalette.Bad else HelixPalette.Ink2, style = MaterialTheme.typography.bodyMedium)
        if (rec.sizeBytes > 0 && s != app.helix.offline.DownloadStatus.FAILED) LinearProgressIndicator(progress = { (rec.bytesDownloaded.toFloat() / rec.sizeBytes).coerceIn(0f, 1f) }, modifier = Modifier.fillMaxWidth())
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            when (s) {
                app.helix.offline.DownloadStatus.PAUSED -> TextButton({ hub.resume(rec.localId) }) { Text("Resume") }
                app.helix.offline.DownloadStatus.FAILED -> if (rec.reason != app.helix.offline.Reason.NOT_AUTHORIZED) TextButton({ hub.resume(rec.localId) }) { Text("Retry") }
                else -> TextButton({ hub.pause(rec.localId) }) { Text("Pause") }
            }
            TextButton({ hub.remove(rec.localId) }) { Text(if (s == app.helix.offline.DownloadStatus.COMPLETED) "Remove" else "Cancel") }
        }
    }
}

internal fun statusText(r: app.helix.offline.DownloadRecord): String = when (r.status) {
    app.helix.offline.DownloadStatus.QUEUED -> if (r.reason == app.helix.offline.Reason.PREPARING) "Preparing on your Home" else "Waiting"
    app.helix.offline.DownloadStatus.AUTHORIZING -> "Asking your Home"
    app.helix.offline.DownloadStatus.DOWNLOADING -> "Downloading ${r.bytesDownloaded.mb()} of ${r.sizeBytes.mb()}"
    app.helix.offline.DownloadStatus.VERIFYING -> "Checking the copy"
    app.helix.offline.DownloadStatus.COMPLETED -> "Ready · ${r.sizeBytes.mb()}"
    app.helix.offline.DownloadStatus.PAUSED -> if (r.reason == app.helix.offline.Reason.WAITING_FOR_NETWORK) "Paused: waiting for a connection" else if (r.reason == app.helix.offline.Reason.SIGNED_OUT) "Paused: sign in again" else "Paused"
    app.helix.offline.DownloadStatus.FAILED -> when (r.reason) {
        app.helix.offline.Reason.NOT_AUTHORIZED -> "Your Home doesn't allow downloading this. Ask the Home owner."
        app.helix.offline.Reason.NO_SPACE -> "Not enough free space on this device"
        app.helix.offline.Reason.OVER_LIMIT -> "Over your download storage limit"
        app.helix.offline.Reason.AUTHORIZATION_EXPIRED -> "Authorization expired. Retry while connected."
        app.helix.offline.Reason.CORRUPT -> "The copy didn't verify. Retry."
        app.helix.offline.Reason.STORAGE_FULL_HOME -> "Your Home has no room to prepare that quality"
        app.helix.offline.Reason.PREPARE_FAILED -> "Your Home couldn't prepare that quality"
        app.helix.offline.Reason.WAITING_FOR_NETWORK -> "Waiting for a connection"
        else -> "Failed"
    }
}
internal fun Long.mb(): String = if (this >= 1_073_741_824L) "%.1f GB".format(this / 1_073_741_824.0) else "%d MB".format(this / 1_048_576)

/** "Play on TV": lists the member's own opted-in TVs. Nothing plays until the TV accepts (or its owner chose auto-play there). */
@Composable
private fun CastControl(id: String, positionSeconds: Double) {
    val http = Helix.container.manager()?.http ?: return
    val scope = rememberCoroutineScope()
    val controller = remember(http) { app.helix.cast.CastController(app.helix.cast.HttpCastApi(http)) }
    var receivers by remember { mutableStateOf<List<app.helix.cast.Receiver>?>(null) }
    var handoff by remember { mutableStateOf<app.helix.cast.Handoff?>(null) }
    var note by remember { mutableStateOf<String?>(null) }
    LaunchedEffect(handoff?.id) {
        val h = handoff ?: return@LaunchedEffect
        while (true) { kotlinx.coroutines.delay(2_000); val cur = runCatching { controller.status(h) }.getOrNull() ?: break; handoff = cur
            if (cur.state in setOf("ended", "declined", "cancelled", "expired", "returned", "error")) { note = when (cur.state) { "declined" -> "The TV declined."; "expired" -> "The TV didn't answer."; "ended" -> "Finished on the TV."; else -> null }; handoff = null; break } }
    }
    Column(verticalArrangement = Arrangement.spacedBy(HelixSpacing.S2.dp)) {
        val h = handoff
        if (h == null) {
            OutlinedButton({ scope.launch { receivers = runCatching { controller.pickerReceivers() }.recoverCatching { controller.receivers() }.getOrDefault(emptyList()); note = null } }, Modifier.heightIn(min = HelixA11y.MinTouchTargetDp.dp)) { Icon(Icons.Filled.Tv, null); Spacer(Modifier.width(8.dp)); Text("Play on TV") }
            receivers?.let { list ->
                if (list.isEmpty()) Text("No TV is ready. On your TV, open Account and turn on \"Play from my other devices\".", color = HelixPalette.Ink3, style = MaterialTheme.typography.bodySmall)
                list.forEach { r -> TextButton({ scope.launch { runCatching { controller.handOff(r, id, positionSeconds) }.onSuccess { handoff = it; receivers = null; note = "Waiting for ${r.name}…" }.onFailure { note = "Couldn't reach ${r.name}." } } }, Modifier.heightIn(min = HelixA11y.MinTouchTargetDp.dp), enabled = r.available) {
                    Text(r.name + (if (!r.available) " · not available" else r.activePlayback?.let { " · playing now" } ?: "") + if (r.available && !r.autoAccept) " · asks on the TV" else "") } }
            }
        } else {
            Text(when (h.state) { "pending" -> note ?: "Waiting for the TV…"; "paused" -> "Paused on TV"; else -> "Playing on TV" } + (h.positionSeconds?.let { " · ${formatTime((it * 1000).toLong())}" } ?: ""), color = HelixPalette.Ink2)
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                if (h.state == "paused") OutlinedButton({ scope.launch { runCatching { controller.play(h) } } }) { Text("Play") } else OutlinedButton({ scope.launch { runCatching { controller.pause(h) } } }) { Text("Pause") }
                OutlinedButton({ scope.launch { runCatching { controller.seek(h, ((h.positionSeconds ?: 0.0) - 10).coerceAtLeast(0.0)) } } }) { Text("−10s") }
                OutlinedButton({ scope.launch { runCatching { controller.seek(h, (h.positionSeconds ?: 0.0) + 30) } } }) { Text("+30s") }
                Button({ scope.launch { runCatching { controller.returnToThisDevice(h) }; handoff = null; note = "Stopped on the TV." } }) { Text("Stop") }
            }
        }
        note?.let { if (handoff == null) Text(it, color = HelixPalette.Ink3, style = MaterialTheme.typography.bodySmall) }
    }
}
