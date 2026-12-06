package app.helix.cinema.phone

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.horizontalScroll
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import app.helix.cinema.*
import kotlinx.coroutines.delay

/**
 * Semantic Discovery inside Explore. Shown only when the Home advertises Helix Intelligence ([LocalIntelCaps]); otherwise
 * Explore's classic search is untouched. The member chooses Words (strong lexical) or Words and meaning (hybrid). Meaning
 * is offered only when the Home says it is available now, and when the Home falls back it says so here.
 * Returns true when it drew results, so Explore can skip its classic list.
 */
@Composable
fun IntelDiscoveryResults(query: String, onOpen: (String) -> Unit): Boolean {
    val caps = LocalIntelCaps.current
    val s = LocalSource.current
    if (!caps.enabled || query.isBlank()) return false
    var mode by remember(caps.canUseMeaning) { mutableStateOf(if (caps.canUseMeaning) DiscoveryMode.Meaning else DiscoveryMode.Words) }
    var settled by remember { mutableStateOf(query) }
    // Typing settles for 350 ms before the Home is asked: the Home ranks, so fewer, steadier requests.
    LaunchedEffect(query) { delay(350); settled = query }
    Column(Modifier.fillMaxWidth().padding(top = 12.dp)) {
        Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
            Label("Search by", Modifier.padding(end = 4.dp))
            IntelChip(DiscoveryMode.Words.label, mode == DiscoveryMode.Words) { mode = DiscoveryMode.Words }
            IntelChip(DiscoveryMode.Meaning.label, mode == DiscoveryMode.Meaning, enabled = caps.canUseMeaning) { mode = DiscoveryMode.Meaning }
        }
        if (!caps.canUseMeaning) IntelNote("Matching by meaning is not available on this Home right now. Words search is working.")
        val load = rememberIntel(settled, mode, s.homeState()) { s.intelligence.discover(settled, mode) }
        IntelGate(load, "Discovery") { r ->
            IntelText.degraded(r.degraded)?.let { IntelNote(it) }
            if (r.hits.isEmpty()) {
                Column(Modifier.padding(vertical = 32.dp)) { CosText("Nothing matches", CosType.title(24)); CosText("Try a theme, a director, a year or a genre.", CosType.body(14, Cos.Muted), Modifier.padding(top = 6.dp)) }
            } else {
                IntelNote("${r.total} ${if (r.total == 1) "match" else "matches"}")
                r.hits.forEach { h -> s.title(h.titleId)?.let { t ->
                    IntelTitleRow(t, { onOpen(t.id) }) { IntelText.matchLine(h.why)?.let { CosText(it, CosType.body(12, Cos.Dim), Modifier.padding(top = 2.dp)) } }
                } }
            }
        }
    }
    return true
}

/** Similar titles for a title's Detail screen. Draws nothing unless the Home offers it and has something to say. */
@Composable
fun SimilarTitles(titleId: String, onOpen: (String) -> Unit) {
    val caps = LocalIntelCaps.current
    if (!caps.enabled || !caps.similar) return
    val s = LocalSource.current
    val load = rememberIntel(titleId) { s.intelligence.similar(titleId) }
    val r = (load.state as? Intel.Ok)?.value ?: return
    val shown = r.hits.mapNotNull { h -> s.title(h.titleId)?.let { h to it } }.filter { it.second.id != titleId }
    if (shown.isEmpty()) return
    Label("Similar titles", Modifier.padding(top = 24.dp, bottom = 4.dp))
    IntelNote(if (r.method == "meaning") "Chosen by meaning. This is a model’s inference." else "Chosen from shared genres and people.")
    shown.take(8).forEach { (h, t) -> IntelTitleRow(t, { onOpen(t.id) }) { IntelText.matchLine(h.why)?.let { CosText(it, CosType.body(12, Cos.Dim), Modifier.padding(top = 2.dp)) } } }
}

/** Entry points shown on Explore when the engine is on: only features the Home actually offers. */
@Composable
fun IntelShortcuts(nav: PhoneNav) {
    val caps = LocalIntelCaps.current
    if (!caps.enabled) return
    Column(Modifier.fillMaxWidth().padding(top = 18.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        if (caps.ask) Shortcut("Ask Helix", "Describe what you want. Answers come from your own library.") { nav.push(PhoneRoute.Ask) }
        if (caps.constellations) Shortcut("Constellations", "Themes and connections between the titles you can see.") { nav.push(PhoneRoute.Themes) }
        if (caps.curator) Shortcut("Personal Curator", "Picks, overlooked titles and viewing programmes. Your history is used only if you turn it on.") { nav.push(PhoneRoute.Curator) }
    }
}

@Composable private fun Shortcut(title: String, body: String, onClick: () -> Unit) =
    Panel(Modifier.fillMaxWidth().heightIn(min = 72.dp).noRipple(onClick, androidx.compose.ui.semantics.Role.Button).padding(14.dp)) {
        CosText(title, CosType.body(16, Cos.Text, androidx.compose.ui.text.font.FontWeight.SemiBold))
        CosText(body, CosType.body(13, Cos.Muted), Modifier.padding(top = 4.dp))
    }
