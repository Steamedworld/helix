package app.helix.cinema.phone

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.horizontalScroll
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import app.helix.cinema.*
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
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
    val nav = LocalNav.current
    if (!caps.enabled || query.isBlank()) return false
    var mode by remember(caps.canUseMeaning) { mutableStateOf(if (caps.canUseMeaning) DiscoveryMode.Meaning else DiscoveryMode.Words) }
    var settled by remember { mutableStateOf(query) }
    // Typing settles for 350 ms before the Home is asked: the Home ranks, so fewer, steadier requests.
    LaunchedEffect(query) { delay(350); settled = query }
    // Interpretation edits belong to one request: a new request starts clean.
    var edits by remember(settled) { mutableStateOf(SearchEdits()) }
    var wordsOnly by remember(settled) { mutableStateOf(false) }
    val interpret = caps.ask && !wordsOnly
    Column(Modifier.fillMaxWidth().padding(top = 12.dp)) {
        Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
            Label("Search by", Modifier.padding(end = 4.dp))
            IntelChip(DiscoveryMode.Words.label, mode == DiscoveryMode.Words) { mode = DiscoveryMode.Words }
            IntelChip(DiscoveryMode.Meaning.label, mode == DiscoveryMode.Meaning, enabled = caps.canUseMeaning) { mode = DiscoveryMode.Meaning }
        }
        if (!caps.canUseMeaning) IntelNote("Matching by meaning is not available on this Home right now. Words search is working.")
        val load = rememberIntel(settled, mode, s.homeState(), edits, interpret) { if (interpret) s.intelligence.interpretedSearch(settled, mode, edits) else s.intelligence.discover(settled, mode) }
        IntelGate(load, "Discovery") { r ->
            val u = r.understanding?.takeIf { it.discovery }
            if (u != null) Understanding(u,
                onRemove = { id -> edits = edits.copy(drop = (edits.drop + id).distinct(), yearFrom = if (id == "year") null else edits.yearFrom, yearTo = if (id == "year") null else edits.yearTo,
                    minMinutes = if (id == "runtime") null else edits.minMinutes, maxMinutes = if (id == "runtime") null else edits.maxMinutes) },
                onRestore = { id -> edits = edits.copy(drop = edits.drop - id) },
                onAdjust = { e -> edits = e.copy(drop = edits.drop.filterNot { (it == "year" && (e.yearFrom != null || e.yearTo != null)) || (it == "runtime" && (e.minMinutes != null || e.maxMinutes != null)) }) },
                current = edits,
                onWordsOnly = { wordsOnly = true },
                onAsk = { nav.push(PhoneRoute.Ask(settled.trim())) })
            if (wordsOnly && caps.ask) CosText("Read it as a request again", CosType.body(13, Cos.Accent, FontWeight.SemiBold), Modifier.heightIn(min = 44.dp).clickable(role = Role.Button) { wordsOnly = false }.padding(vertical = 10.dp))
            IntelText.degraded(r.degraded)?.let { IntelNote(it) }
            if (r.hits.isEmpty()) {
                Column(Modifier.padding(vertical = 32.dp)) {
                    CosText(if (u != null) "Nothing in your libraries fits all of that" else "Nothing matches", CosType.title(24))
                    CosText(if (u != null) "Remove a condition above, or search these words instead." else "Try a theme, a director, a year or a genre.", CosType.body(14, Cos.Muted), Modifier.padding(top = 6.dp))
                }
            } else {
                IntelNote("${r.total} ${if (r.total == 1) "match" else "matches"}")
                r.hits.forEach { h -> s.title(h.titleId)?.let { t ->
                    IntelTitleRow(t, { onOpen(t.id) }) {
                        if (h.reasons.isNotEmpty()) CosText(h.reasons.take(3).joinToString(" · ") { if (it.inferred) "${it.text} (inferred)" else it.text }, CosType.body(12, Cos.Dim), Modifier.padding(top = 2.dp))
                        else IntelText.matchLine(h.why)?.let { CosText(it, CosType.body(12, Cos.Dim), Modifier.padding(top = 2.dp)) }
                    }
                } }
            }
        }
    }
    return true
}

@OptIn(ExperimentalLayoutApi::class)
/** What the Home understood from a discovery request: every condition removable, years and length adjustable, gaps named. Same contract as the web Search screen. */
@Composable
fun Understanding(u: SearchUnderstanding, onRemove: (String) -> Unit, onRestore: (String) -> Unit, onAdjust: (SearchEdits) -> Unit, current: SearchEdits, onWordsOnly: () -> Unit, onAsk: (() -> Unit)?) {
    var editing by remember(u) { mutableStateOf<String?>(null) }
    var from by remember(editing) { mutableStateOf("") }
    var to by remember(editing) { mutableStateOf("") }
    Column(Modifier.fillMaxWidth().padding(top = 12.dp).semantics { contentDescription = "What Helix understood" }) {
        Label("Understood")
        FlowRow(Modifier.padding(top = 8.dp), horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            u.understood.forEach { c ->
                Row(Modifier.heightIn(min = 44.dp).border(1.dp, if (c.kind == "exclude") Cos.AttnLine else Cos.Line, RoundedCornerShape(2.dp)).background(Cos.Fill, RoundedCornerShape(2.dp)).padding(start = 10.dp), verticalAlignment = Alignment.CenterVertically) {
                    val adjustable = c.kind == "year" || c.kind == "runtime"
                    CosText(c.label, CosType.body(13, if (c.kind == "exclude") Cos.Attn else Cos.Text, FontWeight.Medium),
                        if (adjustable) Modifier.clickable(role = Role.Button, onClickLabel = "Change ${c.label}") { editing = c.kind }.semantics { contentDescription = "Change ${c.label}" } else Modifier)
                    Box(Modifier.size(44.dp).clickable(role = Role.Button) { onRemove(c.id) }.semantics { contentDescription = "Remove ${c.label}" }, contentAlignment = Alignment.Center) { CosText("×", CosType.body(16, Cos.Muted)) }
                }
            }
            if (u.understood.isEmpty()) CosText("No conditions left.", CosType.body(13, Cos.Muted))
        }
        editing?.let { kind ->
            Row(Modifier.padding(top = 10.dp), horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                NumberBox(if (kind == "year") "From year" else "Minimum minutes", from) { from = it }
                NumberBox(if (kind == "year") "To year" else "Maximum minutes", to) { to = it }
                IntelChip("Apply", false) {
                    fun n(v: String, lo: Int, hi: Int) = v.trim().toIntOrNull()?.takeIf { it in lo..hi }
                    onAdjust(if (kind == "year") current.copy(yearFrom = n(from, 1870, 2200), yearTo = n(to, 1870, 2200)) else current.copy(minMinutes = n(from, 10, 600), maxMinutes = n(to, 10, 600)))
                    editing = null
                }
                IntelChip("Cancel", false) { editing = null }
            }
        }
        if (u.removed.isNotEmpty()) FlowRow(Modifier.padding(top = 8.dp), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            CosText("Removed:", CosType.body(12, Cos.Muted))
            u.removed.forEach { id -> val name = id.substringAfter(':', id)
                CosText("$name · put back", CosType.body(12, Cos.Accent, FontWeight.SemiBold), Modifier.heightIn(min = 32.dp).clickable(role = Role.Button) { onRestore(id) }.semantics { contentDescription = "Put back $name" }) }
        }
        val unusable = IntelText.missing(u.unsupported)
        if (unusable.isNotEmpty()) CosText("Not used: ${unusable.joinToString(", ") { IntelText.unsupported[it] ?: it }}. Your libraries don’t record ${if (unusable.size == 1) "this" else "these"}, so Helix doesn’t guess.",
            CosType.body(13, Cos.Text), Modifier.padding(top = 10.dp))
        IntelText.exclusionLines(u.unsupported).forEach { CosText(it, CosType.body(13, Cos.Text), Modifier.padding(top = 10.dp)) }
        u.notices.mapNotNull { IntelText.askNotice[it] }.forEach { IntelNote(it) }
        if (u.relaxations.isNotEmpty()) IntelNote("Closest: " + u.relaxations.joinToString(" · ") { (d, n) -> "without $d, $n ${if (n == 1) "title" else "titles"}" })
        Row(Modifier.padding(top = 4.dp), horizontalArrangement = Arrangement.spacedBy(18.dp)) {
            CosText("Search these words instead", CosType.body(13, Cos.Accent, FontWeight.SemiBold), Modifier.heightIn(min = 44.dp).clickable(role = Role.Button, onClick = onWordsOnly).padding(vertical = 12.dp))
            if (onAsk != null) CosText("Continue in Ask Helix", CosType.body(13, Cos.Accent, FontWeight.SemiBold), Modifier.heightIn(min = 44.dp).clickable(role = Role.Button, onClick = onAsk).padding(vertical = 12.dp))
        }
    }
}

@Composable
private fun NumberBox(label: String, value: String, onChange: (String) -> Unit) =
    Column {
        CosText(label, CosType.body(11, Cos.Muted))
        BasicTextField(value, { v -> onChange(v.filter { it.isDigit() }.take(4)) }, singleLine = true, textStyle = CosType.body(14, Cos.Text, FontWeight.Medium), cursorBrush = SolidColor(Cos.Accent),
            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
            modifier = Modifier.width(84.dp).heightIn(min = 44.dp).border(1.dp, Cos.Line, RoundedCornerShape(2.dp)).padding(horizontal = 8.dp, vertical = 12.dp).semantics { contentDescription = label })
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
    // Wave XI-C: Pathways come from a verified cultural package, independently of Helix Intelligence.
    CulturalShortcut(nav)
    if (!caps.enabled) return
    Column(Modifier.fillMaxWidth().padding(top = 18.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        if (caps.ask) Shortcut("Ask Helix", "Describe what you want. Answers come from your own library.") { nav.push(PhoneRoute.Ask()) }
        if (caps.constellations) Shortcut("Constellations", "Themes and connections between the titles you can see.") { nav.push(PhoneRoute.Themes) }
        if (caps.curator) Shortcut("Personal Curator", "Picks, overlooked titles and viewing programmes. Your history is used only if you turn it on.") { nav.push(PhoneRoute.Curator) }
    }
}

@Composable private fun Shortcut(title: String, body: String, onClick: () -> Unit) =
    IntelPanel(Modifier.fillMaxWidth().heightIn(min = 72.dp).noRipple(onClick, androidx.compose.ui.semantics.Role.Button)) {
        CosText(title, CosType.body(16, Cos.Text, androidx.compose.ui.text.font.FontWeight.SemiBold))
        CosText(body, CosType.body(13, Cos.Muted), Modifier.padding(top = 4.dp))
    }
