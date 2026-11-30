package app.helix.mobile

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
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
import app.helix.design.HelixA11y
import app.helix.design.HelixSpacing

@Composable
fun YouScreen(nav: NavHostController, app: AppViewModel, ready: AppState.Ready) {
    val vm: YouViewModel = viewModel()
    val ui by vm.ui.collectAsState(); val devices by vm.devices.collectAsState()
    val media = remember { { u: String? -> Helix.container.api()?.media(u) } }
    LazyColumn(Modifier.fillMaxSize().statusBarsPadding(), contentPadding = PaddingValues(HelixSpacing.S4.dp), verticalArrangement = Arrangement.spacedBy(HelixSpacing.S5.dp)) {
        item {
            Text(ready.user.displayName, style = MaterialTheme.typography.displayLarge)
            Text(ready.homeUrl.removeSuffix("/"), color = HelixPalette.Ink3, style = MaterialTheme.typography.bodyMedium)
            Spacer(Modifier.height(HelixSpacing.S3.dp))
            Row(horizontalArrangement = Arrangement.spacedBy(HelixSpacing.S2.dp)) {
                OutlinedButton({ nav.navigate(Routes.Downloads) }, Modifier.heightIn(min = HelixA11y.MinTouchTargetDp.dp)) { Text("Downloads") }
                OutlinedButton({ app.addMember() }, Modifier.heightIn(min = HelixA11y.MinTouchTargetDp.dp)) { Text("Switch member") }
                OutlinedButton({ app.signOut() }, Modifier.heightIn(min = HelixA11y.MinTouchTargetDp.dp)) { Text("Sign out") }
            }
        }
        item { Section("Watchlist") { Shelf(ui.watchlist, media, nav, vm::refresh, "Your watchlist is empty.") } }
        item { Section("Recently watched") { Shelf(ui.history, media, nav, vm::refresh, "Nothing watched yet.") } }
        item { Section("Signed-in devices") {
            when (val d = devices) {
                Load.Loading -> LinearProgressIndicator(Modifier.fillMaxWidth())
                is Load.Failed -> Text(d.message, color = HelixPalette.Bad)
                is Load.Ready -> Column(verticalArrangement = Arrangement.spacedBy(HelixSpacing.S2.dp)) {
                    d.value.forEach { s ->
                        Row(Modifier.fillMaxWidth().heightIn(min = HelixA11y.MinTouchTargetDp.dp), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = androidx.compose.ui.Alignment.CenterVertically) {
                            Column(Modifier.weight(1f)) { Text(s.deviceName + if (s.current) " (this device)" else "", style = MaterialTheme.typography.titleMedium); Text(s.platform.replace('_', ' '), color = HelixPalette.Ink3, style = MaterialTheme.typography.bodySmall) }
                            if (!s.current) TextButton({ vm.revokeDevice(s.id) }) { Text("Sign out") }
                        }
                    }
                }
            }
        } }
        item { TextButton({ app.forgetHome() }, Modifier.heightIn(min = HelixA11y.MinTouchTargetDp.dp)) { Text("Disconnect from this Home", color = HelixPalette.Bad) } }
    }
}

@Composable private fun Section(title: String, content: @Composable () -> Unit) {
    Column { Text(title, style = MaterialTheme.typography.titleLarge, modifier = Modifier.semantics { heading() }); Spacer(Modifier.height(HelixSpacing.S3.dp)); content() }
}

@Composable
private fun Shelf(load: Load<List<app.helix.data.ItemCard>>, media: (String?) -> String?, nav: NavHostController, retry: () -> Unit, empty: String) {
    when (load) {
        Load.Loading -> LinearProgressIndicator(Modifier.fillMaxWidth())
        is Load.Failed -> Row { Text(load.message, color = HelixPalette.Bad); TextButton(retry) { Text("Retry") } }
        is Load.Ready -> if (load.value.isEmpty()) Text(empty, color = HelixPalette.Ink3)
        else LazyRow(horizontalArrangement = Arrangement.spacedBy(HelixSpacing.S3.dp)) { items(load.value, key = { it.id }) { PosterCard(it, media, { nav.openItem(it) }) } }
    }
}
