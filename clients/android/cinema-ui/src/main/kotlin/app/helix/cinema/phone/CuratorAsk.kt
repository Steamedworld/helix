package app.helix.cinema.phone

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.unit.dp
import app.helix.cinema.*
import kotlinx.coroutines.launch

/**
 * Personal Curator. Everything is computed by the Home from this member's own signals; the app stores nothing.
 * History is used only after the member turns it on here, and turning it off (or resetting) deletes what the Home learned.
 */
@Composable
fun CuratorScreen(wide: Boolean) {
    val s = LocalSource.current; val nav = LocalNav.current; val scope = rememberCoroutineScope()
    var nonce by remember { mutableIntStateOf(0) }
    var busy by remember { mutableStateOf(false) }
    var notice by remember { mutableStateOf<String?>(null) }
    Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(top = LocalTopInset.current + 8.dp).padding(horizontal = 20.dp).padding(bottom = 28.dp)) {
        BackKey(Modifier.offset(x = (-8).dp))
        IntelHeading("DISCOVER", "Personal Curator")
        if (!LocalIntelCaps.current.curator) { Unavailable("Personal Curator is off", "An administrator has not turned on Helix Intelligence for this Home. Search and your library work as before.", Modifier.padding(top = 24.dp)); return@Column }
        val load = rememberIntel(nonce, s.homeState()) { s.intelligence.curator() }
        IntelGate(load, "Personal Curator") { d ->
            val profile = rememberIntel(nonce, d.consent) { s.intelligence.curatorProfile() }
            IntelPanel(Modifier.fillMaxWidth().padding(top = 8.dp, bottom = 18.dp)) {
                Label(if (d.consent) "Personal suggestions are on" else "Personal suggestions are off", color = Cos.Accent)
                CosText(
                    if (d.consent) "Helix uses what you have watched and saved on this Home to weigh themes, genres and creators. It stores only those weights, privately, never the titles. Nobody else sees them, including administrators. You can reset or turn this off at any time and it is deleted."
                    else "When on, Helix uses what you have watched and saved on this Home to suggest what to watch next. It stores only weights for themes, genres and creators, privately. It is off until you turn it on.",
                    CosType.body(13, Cos.Muted), Modifier.padding(top = 8.dp, bottom = 12.dp))
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Key(if (d.consent) "Turn off and delete" else "Turn on", {
                        scope.launch { busy = true; val r = s.intelligence.setCuratorConsent(!d.consent); notice = (r as? Intel.Failed)?.why ?: if (d.consent) "Personal suggestions are off. What Helix learned was deleted." else "Personal suggestions are on."; busy = false; nonce++ }
                    }, Modifier.fillMaxWidth(), variant = if (d.consent) KeyVariant.Default else KeyVariant.Primary, enabled = !busy)
                    if (d.consent) Key("Reset what Helix learned", {
                        scope.launch { busy = true; val r = s.intelligence.resetCuratorProfile(); notice = (r as? Intel.Failed)?.why ?: "Reset. Helix will learn again from your current history."; busy = false; nonce++ }
                    }, Modifier.fillMaxWidth(), enabled = !busy)
                }
                notice?.let { IntelNote(it, Modifier.padding(top = 8.dp)) }
                (profile.state as? Intel.Ok)?.value?.let { p ->
                    if (d.consent) {
                        Label("What Helix has learned", Modifier.padding(top = 16.dp, bottom = 4.dp))
                        CosText("Weights only, from ${p.basedOnTitles} ${if (p.basedOnTitles == 1) "title" else "titles"}. No titles or dates are stored.", CosType.body(12, Cos.Dim))
                        listOf("Themes" to p.themes, "Genres" to p.genres, "Creators" to p.creators).filter { it.second.isNotEmpty() }.forEach { (name, ws) ->
                            CosText("$name: " + ws.take(6).joinToString(", ") { it.label }, CosType.body(13, Cos.Text), Modifier.padding(top = 6.dp))
                        }
                    }
                }
            }
            CulturalSuggestionSwitch(d.publishedBy) { nonce++ }
            d.notices.forEach { n -> IntelText.curatorNotice[n]?.let { IntelNote(it) } }
            if (d.picks.isNotEmpty()) { Label(if (d.basis == "history") "Picked for you" else "Starting points", Modifier.padding(top = 8.dp, bottom = 4.dp)); d.picks.forEach { PickRow(it) } }
            if (d.overlooked.isNotEmpty()) { Label("Overlooked in your library", Modifier.padding(top = 20.dp, bottom = 4.dp)); d.overlooked.forEach { PickRow(it) } }
            ProgrammeBuilder()
        }
    }
}

@Composable
private fun PickRow(p: Pick) {
    val s = LocalSource.current; val nav = LocalNav.current
    val t = s.title(p.titleId) ?: return
    IntelTitleRow(t, { nav.push(PhoneRoute.Detail(t.id)) }) {
        Row(Modifier.padding(top = 4.dp), verticalAlignment = Alignment.Top, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            ProvenanceChip(if (p.inferred) "INFERRED" else "FACT")
            CosText(p.reason, CosType.body(12, Cos.Muted), Modifier.weight(1f))
        }
        p.published.forEach { line ->
            Row(Modifier.padding(top = 4.dp), verticalAlignment = Alignment.Top, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                ProvenanceChip("PUBLISHED"); CosText(line, CosType.body(12, Cos.Muted), Modifier.weight(1f))
            }
        }
        EvidenceDisclosure(p.evidence, "Why Helix thinks so")
    }
}

/** A short themed viewing programme within a time budget. Saving it makes a private, hand-picked collection. */
@Composable
private fun ProgrammeBuilder() {
    val s = LocalSource.current; val nav = LocalNav.current; val scope = rememberCoroutineScope()
    var theme by remember { mutableStateOf<String?>(null) }
    var minutes by remember { mutableIntStateOf(300) }
    var result by remember { mutableStateOf<Intel<ProgrammeView>?>(null) }
    var saved by remember { mutableStateOf<String?>(null) }
    var busy by remember { mutableStateOf(false) }
    val themes = rememberIntel { s.intelligence.themes() }
    Label("Viewing programme", Modifier.padding(top = 26.dp, bottom = 4.dp))
    CosText("A short run of titles on one theme that fits the time you have.", CosType.body(13, Cos.Muted))
    (themes.state as? Intel.Ok)?.value?.takeIf { it.isNotEmpty() }?.let { list ->
        Row(Modifier.horizontalScroll(rememberScrollState()).padding(top = 10.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            IntelChip("Any theme", theme == null) { theme = null }
            list.forEach { t -> IntelChip(t.label, theme == t.id) { theme = t.id } }
        }
    }
    Row(Modifier.padding(top = 8.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        listOf(120 to "2 h", 300 to "5 h", 480 to "8 h").forEach { (m, l) -> IntelChip(l, minutes == m) { minutes = m } }
    }
    Key("Build programme", { scope.launch { busy = true; saved = null; result = s.intelligence.programme(theme, minutes); busy = false } }, Modifier.padding(top = 10.dp), variant = KeyVariant.Primary, enabled = !busy)
    when (val r = result) {
        is Intel.Ok -> {
            val p = r.value
            p.notices.forEach { n -> IntelText.curatorNotice[n]?.let { IntelNote(it) } }
            if (p.entries.isNotEmpty()) {
                CosText("${p.themeLabel.ifBlank { "Programme" }} · ${p.totalMinutes / 60} h ${p.totalMinutes % 60} min", CosType.body(14, Cos.Text, FontWeight.SemiBold), Modifier.padding(top = 12.dp))
                p.entries.forEach { e -> s.title(e.titleId)?.let { t -> IntelTitleRow(t, { nav.push(PhoneRoute.Detail(t.id)) }) { CosText("${e.minutes} min", CosType.body(12, Cos.Dim)) } } }
                Key("Save as a private collection", {
                    scope.launch { busy = true; val name = p.themeLabel.ifBlank { "Viewing programme" }; val w = s.intelligence.saveProgramme(name, p.entries.map { it.titleId }); saved = (w as? Intel.Failed)?.why ?: "Saved as “$name”. It is private to you."; busy = false; s.ensureCollections() }
                }, Modifier.padding(top = 8.dp), enabled = !busy)
                saved?.let { IntelNote(it) }
            }
        }
        is Intel.Off -> IntelNote(r.why)
        is Intel.Failed -> IntelNote(r.why)
        null -> {}
    }
}

/**
 * Ask Helix: conversational discovery that answers only from stored facts, inside the member's own libraries.
 * Basic (deterministic) mode: the Home turns the question into a structured plan and runs scoped read-only searches.
 * Conversations are ephemeral and end when this screen closes. What the metadata cannot answer is said plainly.
 */
@Composable
fun AskScreen(wide: Boolean, prefill: String = "") {
    val s = LocalSource.current; val nav = LocalNav.current; val scope = rememberCoroutineScope()
    var q by remember { mutableStateOf(prefill.take(300)) }
    var answer by remember { mutableStateOf<AskView?>(null) }
    var failure by remember { mutableStateOf<Intel.Failed?>(null) }
    var busy by remember { mutableStateOf(false) }
    var conv by remember { mutableStateOf<String?>(null) }
    var offWhy by remember { mutableStateOf<String?>(null) }
    // The conversation lives on the Home only for as long as this screen does.
    DisposableEffect(Unit) { onDispose { conv?.let { id -> kotlinx.coroutines.CoroutineScope(kotlinx.coroutines.Dispatchers.Default + kotlinx.coroutines.SupervisorJob()).launch { s.intelligence.endAsk(id) } } } }
    fun submit(text: String) {
        val t = text.trim(); if (t.isEmpty() || busy) return
        scope.launch {
            busy = true; failure = null
            when (val r = s.intelligence.ask(t, conv)) {
                is Intel.Ok -> { conv = r.value.conversationId; answer = r.value; q = "" }
                is Intel.Off -> offWhy = r.why
                is Intel.Failed -> { if (r.ended) conv = null; failure = r }
            }
            busy = false
        }
    }
    Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(top = LocalTopInset.current + 8.dp).padding(horizontal = 20.dp).padding(bottom = 28.dp)) {
        BackKey(Modifier.offset(x = (-8).dp))
        IntelHeading("DISCOVER", "Ask Helix", "Ask for something to watch in your own libraries. Helix reads your question as filters and themes, runs on this Home, and answers only from what is stored about your titles.")
        if (!LocalIntelCaps.current.ask || offWhy != null) { Unavailable("Ask Helix is off", offWhy ?: "An administrator has not turned on Helix Intelligence for this Home. Search and your library work as before.", Modifier.padding(top = 24.dp)); return@Column }
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
            Box(Modifier.weight(1f).heightIn(min = 50.dp).background(Cos.Fill, RoundedCornerShape(2.dp)).border(1.dp, Cos.Line, RoundedCornerShape(2.dp)).padding(horizontal = 14.dp), contentAlignment = Alignment.CenterStart) {
                if (q.isEmpty()) CosText(if (answer != null) "Refine: only after 2000, shorter, without crime…" else "For example: dramas about grief under two hours", CosType.body(15, Cos.Dim))
                BasicTextField(q, { if (it.length <= 300) q = it }, textStyle = CosType.body(15, Cos.Text), cursorBrush = SolidColor(Cos.Accent), modifier = Modifier.fillMaxWidth().semantics { contentDescription = "Ask Helix" },
                    keyboardOptions = KeyboardOptions(imeAction = ImeAction.Send), keyboardActions = KeyboardActions(onSend = { submit(q) }))
            }
            Key("Ask", { submit(q) }, variant = KeyVariant.Primary, enabled = !busy && q.isNotBlank())
        }
        if (answer != null) Key("New question", { conv?.let { id -> scope.launch { s.intelligence.endAsk(id) } }; conv = null; answer = null; failure = null }, Modifier.padding(top = 10.dp))
        if (answer == null && !busy) Row(Modifier.horizontalScroll(rememberScrollState()).padding(top = 12.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            IntelText.ASK_EXAMPLES.forEach { e -> IntelChip(e, false) { q = e } }
        }
        if (busy) IntelNote("Looking through your library…")
        failure?.let { f -> IntelNote(f.why, Modifier.padding(top = 12.dp)); if (!f.limited && !f.ended) Key("Try again", { submit(q.ifBlank { "" }) }, Modifier.padding(top = 4.dp), variant = KeyVariant.Text) }
        answer?.let { a ->
            CosText(a.summary, CosType.body(16, Cos.Text), Modifier.padding(top = 20.dp).semantics { contentDescription = a.summary })
            if (a.understood.isNotEmpty()) Row(Modifier.horizontalScroll(rememberScrollState()).padding(top = 10.dp), horizontalArrangement = Arrangement.spacedBy(6.dp)) { a.understood.forEach { c -> IntelTag(c) } }
            val unusable = IntelText.missing(a.unsupported)
            if (unusable.isNotEmpty()) IntelNote("Helix cannot answer by ${unusable.joinToString(", ") { IntelText.unsupported[it] ?: it }}: the library does not store it, so it was not guessed.", Modifier.padding(top = 6.dp))
            IntelText.exclusionLines(a.unsupported).forEach { IntelNote(it, Modifier.padding(top = 6.dp)) }
            a.notices.forEach { n -> IntelText.askNotice[n]?.let { IntelNote(it) } }
            if (a.relaxations.isNotEmpty()) IntelNote("To see more: " + a.relaxations.joinToString(", or ") { "drop ${it.first} (${it.second})" } + ".")
            a.matches.forEach { m -> s.title(m.titleId)?.let { t ->
                IntelTitleRow(t, { nav.push(PhoneRoute.Detail(t.id)) }) {
                    m.reasons.forEach { r ->
                        Row(Modifier.padding(top = 4.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) { ProvenanceChip(if (r.inferred) "INFERRED" else "FACT"); CosText(r.text, CosType.body(12, Cos.Muted), Modifier.weight(1f)) }
                        EvidenceDisclosure(r.evidence)
                    }
                }
            } }
        }
    }
}
