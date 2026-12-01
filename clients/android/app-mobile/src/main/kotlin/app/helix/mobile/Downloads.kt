package app.helix.mobile

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import androidx.navigation.NavHostController
import app.helix.android.*
import app.helix.design.HelixA11y
import app.helix.design.HelixSpacing
import app.helix.offline.Choice
import app.helix.offline.DownloadStatus
import app.helix.offline.SubtitleMode
import androidx.compose.foundation.selection.toggleable
import androidx.compose.ui.semantics.Role

/** The member's offline library: available titles, active/paused/failed downloads, storage use, removal. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun DownloadsScreen(nav: NavHostController) {
    val hub = Helix.container.offline
    val items by hub.items.collectAsState(); val conflicts by hub.conflicts.collectAsState()
    var seen by remember { mutableIntStateOf(0) }
    androidx.lifecycle.compose.LifecycleEventEffect(androidx.lifecycle.Lifecycle.Event.ON_RESUME) { seen++ }
    val ready = items.filter { it.status == DownloadStatus.COMPLETED }; val busy = items.filter { it.status != DownloadStatus.COMPLETED }
    Scaffold(containerColor = HelixPalette.Bg0, topBar = { TopAppBar(title = { Text("Downloads") }, navigationIcon = { TextButton({ nav.popBackStack() }) { Text("Back") } }, colors = TopAppBarDefaults.topAppBarColors(containerColor = HelixPalette.Bg0)) }) { pad ->
        LazyColumn(Modifier.padding(pad).fillMaxSize(), contentPadding = PaddingValues(HelixSpacing.S4.dp), verticalArrangement = Arrangement.spacedBy(HelixSpacing.S4.dp)) {
            item {
                val used = items.sumOf { if (it.status == DownloadStatus.COMPLETED) it.sizeBytes else it.bytesDownloaded }
                Text("Using ${used.mb()} on this device" + (hub.limitBytes?.let { " of ${it.mb()}" } ?: ""), color = HelixPalette.Ink2)
                Text("Downloads are private to this app and this household member. Your Home can end an authorization; this device finds out when it next connects.", color = HelixPalette.Ink3, style = MaterialTheme.typography.bodySmall)
            }
            item { DownloadSettings(hub) }
            conflicts.forEach { c ->
                item(key = "c-${c.mediaItemId}") {
                    Card(colors = CardDefaults.cardColors(containerColor = HelixPalette.Bg2)) {
                        Column(Modifier.padding(HelixSpacing.S3.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                            Text("Progress changed elsewhere", style = MaterialTheme.typography.titleMedium)
                            Text("Offline you reached ${formatTime((c.device.positionSeconds * 1000).toLong())}; your Home has ${formatTime((c.home.position_seconds * 1000).toLong())}. Which place should be kept?", color = HelixPalette.Ink2)
                            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                OutlinedButton({ hub.resolveConflict(c, Choice.KEEP_HOME) }, Modifier.heightIn(min = HelixA11y.MinTouchTargetDp.dp)) { Text("Keep the Home's") }
                                Button({ hub.resolveConflict(c, Choice.USE_THIS_DEVICE) }, Modifier.heightIn(min = HelixA11y.MinTouchTargetDp.dp)) { Text("Use this device's") }
                            }
                        }
                    }
                }
            }
            if (busy.isNotEmpty()) { item { Text("In progress", style = MaterialTheme.typography.titleLarge, modifier = Modifier.semantics { heading() }) }; items(busy, key = { it.localId }) { DownloadStatusRow(it, hub) } }
            item { Text("Available offline", style = MaterialTheme.typography.titleLarge, modifier = Modifier.semantics { heading() }) }
            if (ready.isEmpty()) item { Text("Nothing downloaded yet. Open a movie and choose Download.", color = HelixPalette.Ink3) }
            items(ready, key = { "${it.localId}-$seen" }) { r ->
                Card(colors = CardDefaults.cardColors(containerColor = HelixPalette.Bg2), onClick = { nav.navigate(Routes.player(r.mediaItemId, null)) }) {
                    Row(Modifier.fillMaxWidth().padding(HelixSpacing.S3.dp).heightIn(min = HelixA11y.MinTouchTargetDp.dp), verticalAlignment = androidx.compose.ui.Alignment.CenterVertically) {
                        Column(Modifier.weight(1f)) {
                            Text(r.title, style = MaterialTheme.typography.titleMedium)
                            val at = hub.resumeSeconds(r.mediaItemId)
                            val where = if (at >= 5) " · Resume from ${formatTime((at * 1000).toLong())}" else ""
                            Text((if (hub.expired(r.mediaItemId)) "Reconnect to renew" else if (r.reason == app.helix.offline.Reason.NEEDS_SECURING) "Free some space so this copy can be encrypted" else "Downloaded") + " · ${r.sizeBytes.mb()}" + (if (r.quality != "original") " · ${r.quality}" else "") + expiry(r.expiresAt) + where, color = HelixPalette.Ink3, style = MaterialTheme.typography.bodySmall)
                        }
                        TextButton({ hub.remove(r.localId) }) { Text("Remove") }
                    }
                }
            }
        }
    }
}

private fun expiry(at: Long?): String {
    val days = ((at ?: return "") - System.currentTimeMillis()) / 86_400_000
    return if (days in 0..3) (if (days == 0L) " · expires today unless renewed" else " · renew within $days days") else ""
}

/** Rules for when and how much this device downloads, and what subtitles offline copies start with. */
@Composable
private fun DownloadSettings(hub: OfflineHub) {
    var wifi by remember { mutableStateOf(hub.wifiOnly) }
    var charging by remember { mutableStateOf(hub.chargingOnly) }
    var limit by remember { mutableStateOf(hub.limitBytes) }
    val uid = remember { (Helix.container.manager()?.state?.value as? app.helix.auth.AuthState.SignedIn)?.user?.id }
    var mode by remember { mutableStateOf(uid?.let { Helix.container.trackPreferences.get(it).subtitleMode }) }
    @Composable fun toggle(label: String, on: Boolean, set: (Boolean) -> Unit) = Row(
        Modifier.fillMaxWidth().heightIn(min = HelixA11y.MinTouchTargetDp.dp).toggleable(on, role = Role.Switch, onValueChange = set),
        verticalAlignment = androidx.compose.ui.Alignment.CenterVertically) { Text(label, Modifier.weight(1f)); Switch(on, null) }
    Column {
        Text("Download settings", style = MaterialTheme.typography.titleMedium, modifier = Modifier.semantics { heading() })
        toggle("Only on Wi-Fi", wifi) { wifi = it; hub.wifiOnly = it }
        toggle("Only while charging", charging) { charging = it; hub.chargingOnly = it }
        Text("Storage limit", color = HelixPalette.Ink3, style = MaterialTheme.typography.bodySmall)
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            listOf(null to "None", 2L to "2 GB", 8L to "8 GB", 32L to "32 GB").forEach { (gb, label) ->
                val bytes = gb?.times(1_073_741_824L)
                FilterChip(limit == bytes, { limit = bytes; hub.limitBytes = bytes }, { Text(label) })
            }
        }
        if (uid != null && mode != null) {
            Text("Subtitles on downloads", color = HelixPalette.Ink3, style = MaterialTheme.typography.bodySmall)
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                listOf(SubtitleMode.OFF to "Off", SubtitleMode.FORCED_ONLY to "Forced only", SubtitleMode.ON to "On").forEach { (m, label) ->
                    FilterChip(mode == m, { mode = m; Helix.container.trackPreferences.put(uid, Helix.container.trackPreferences.get(uid).copy(subtitleMode = m)) }, { Text(label) })
                }
            }
        }
    }
}
