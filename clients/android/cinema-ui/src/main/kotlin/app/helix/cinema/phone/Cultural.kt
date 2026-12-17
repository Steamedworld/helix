package app.helix.cinema.phone

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import app.helix.cinema.*
import kotlinx.coroutines.launch

/**
 * Wave XI-C..F on phone and tablet: Pathways, a title's Cultural context, published entities, and the Curator switch.
 * Everything shown is what the publisher's verified package says, credited on every screen. Availability is the Home's
 * answer for this member only. While the Cultural Bridge is off these screens are unreachable and the sections render nothing.
 */

/** The publisher credit every cultural surface carries, plus the publisher's page when the package names one. */
@Composable fun CulturalCreditLine(c: CulturalCredit, modifier: Modifier = Modifier) = Column(modifier.padding(top = 8.dp)) {
    CosText(c.line, CosType.body(12, Cos.Dim))
    c.outbound?.let { OutboundKey(it) }
}

/** Opens in the member's own browser only when they choose it. https only; the host is always shown. */
@Composable fun OutboundKey(o: OutboundLink, modifier: Modifier = Modifier) {
    val uri = LocalUriHandler.current
    CosText("${o.label} ↗ (${o.host})", CosType.body(13, Cos.Accent, FontWeight.Medium),
        modifier.heightIn(min = 44.dp).clickable(role = Role.Button) { runCatching { uri.openUri(o.url) } }.padding(vertical = 10.dp)
            .semantics { contentDescription = "${o.label}, opens ${o.host} in your browser" })
}

@Composable fun AvailabilityTag(a: CulturalAvailability, modifier: Modifier = Modifier) {
    val on = a == CulturalAvailability.Available
    Box(modifier.border(1.dp, if (on) Cos.Accent else Cos.Line, RoundedCornerShape(2.dp)).padding(horizontal = 6.dp, vertical = 2.dp)) {
        CosText(a.label, CosType.body(11, if (on) Cos.Accent else Cos.Muted, FontWeight.Medium))
    }
}

@Composable private fun ClaimRows(claims: List<CulturalClaim>) = claims.forEach { c ->
    Column(Modifier.fillMaxWidth().padding(vertical = 6.dp)) {
        ProvenanceChip(CulturalText.claimLabel(c))
        CosText(c.text, CosType.body(14, Cos.Text), Modifier.padding(top = 4.dp))
        c.sources.forEach { src ->
            Row(Modifier.padding(top = 2.dp), verticalAlignment = Alignment.CenterVertically) {
                CosText("Source: " + listOfNotNull(src.label.ifBlank { null }, src.citation).joinToString(" · "), CosType.body(11, Cos.Dim), Modifier.weight(1f, fill = false))
                src.link?.let { OutboundKey(it, Modifier.padding(start = 8.dp)) }
            }
        }
    }
}

@Composable private fun Screen(content: @Composable ColumnScope.() -> Unit) =
    Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(top = LocalTopInset.current + 8.dp).padding(horizontal = 20.dp).padding(bottom = 28.dp)) {
        BackKey(Modifier.offset(x = (-8).dp)); content()
    }

/** Explore entry point, shown only when the Home has published pathways for this member. */
@Composable
fun CulturalShortcut(nav: PhoneNav) {
    val s = LocalSource.current
    val home = rememberIntel(s.homeState()) { s.cultural.home() }
    val h = (home.state as? Intel.Ok)?.value ?: return
    if (h.pathways.isEmpty()) return
    IntelPanel(Modifier.fillMaxWidth().padding(top = 8.dp).heightIn(min = 72.dp).clickable(role = Role.Button) { nav.push(PhoneRoute.Pathways) }) {
        CosText("Pathways", CosType.body(16, Cos.Text, FontWeight.SemiBold))
        CosText("Guided routes through films and the works around them. ${h.credit.line}.", CosType.body(13, Cos.Muted), Modifier.padding(top = 4.dp))
    }
}

@Composable
fun PathwaysScreen(wide: Boolean) {
    val s = LocalSource.current; val nav = LocalNav.current
    val load = rememberIntel(s.homeState()) { s.cultural.home() }
    Screen {
        IntelHeading("EXPLORE", "Pathways", "Routes published by a cultural publisher. Helix shows which stops are in your Home.")
        IntelGate(load, "Pathways") { h ->
            if (h.pathways.isEmpty()) Unavailable("No pathways", "The publisher’s current package has no pathways.", Modifier.padding(top = 24.dp))
            val cols = if (wide) 2 else 1
            h.pathways.chunked(cols).forEach { row ->
                Row(Modifier.fillMaxWidth().padding(bottom = 8.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    row.forEach { p -> IntelPanel(Modifier.weight(1f).heightIn(min = 84.dp).clickable(role = Role.Button) { nav.push(PhoneRoute.Pathway(p.id)) }) {
                        CosText(p.title, CosType.body(17, Cos.Text, FontWeight.Medium))
                        CosText(listOfNotNull("${p.stops} ${if (p.stops == 1) "stop" else "stops"}", p.difficulty, p.summary).joinToString(" · "), CosType.body(12, Cos.Muted), Modifier.padding(top = 4.dp))
                    } }
                    repeat(cols - row.size) { Spacer(Modifier.weight(1f)) }
                }
            }
            CulturalCreditLine(h.credit)
        }
    }
}

@Composable
fun PathwayScreen(r: PhoneRoute.Pathway, wide: Boolean) {
    val s = LocalSource.current; val nav = LocalNav.current; val scope = rememberCoroutineScope()
    val load = rememberIntel(r.id, s.homeState()) { s.cultural.pathway(r.id) }
    var saved by remember(r.id) { mutableStateOf<String?>(null) }
    Screen {
        IntelGate(load, "This pathway") { p ->
            IntelHeading("PATHWAY", p.title, p.summary)
            IntelNote("${p.inYourLibraries} of ${p.stopCount} stops are in your Home." + if (p.withdrawnStops > 0) " ${p.withdrawnStops} withdrawn by the publisher." else "")
            Row(Modifier.fillMaxWidth().padding(vertical = 8.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                p.nextTitleId?.let { id -> Key("Watch next stop", { nav.push(PhoneRoute.Player(id)) }, Modifier.weight(1f), variant = KeyVariant.Primary) }
                if (p.programmeTitleIds.isNotEmpty()) Key("Save as a programme", {
                    scope.launch {
                        val res = s.intelligence.saveProgramme(p.title, p.programmeTitleIds)
                        saved = (res as? Intel.Failed)?.why ?: (res as? Intel.Off)?.why ?: "Saved as a private collection. It does not change if the pathway changes."
                    }
                }, Modifier.weight(1f))
            }
            saved?.let { IntelNote(it) }
            p.stops.forEach { st -> StopRow(st, nav) }
            CulturalCreditLine(p.credit)
        }
    }
}

@Composable private fun StopRow(st: PathwayStop, nav: PhoneNav) {
    val s = LocalSource.current
    when (st) {
        is PathwayStop.Section -> { Label(st.title, Modifier.padding(top = 18.dp, bottom = 4.dp), color = Cos.Accent); st.narration?.let { CosText(it, CosType.body(13, Cos.Muted)) } }
        is PathwayStop.Note -> CosText(st.narration, CosType.body(13, Cos.Muted), Modifier.padding(vertical = 6.dp))
        is PathwayStop.Entity -> IntelPanel(Modifier.fillMaxWidth().padding(vertical = 4.dp).clickable(role = Role.Button) { nav.push(PhoneRoute.CultureEntity(st.id)) }) {
            CosText(st.name, CosType.body(15, Cos.Text, FontWeight.Medium)); st.narration?.let { CosText(it, CosType.body(12, Cos.Muted), Modifier.padding(top = 4.dp)) }
        }
        is PathwayStop.Work -> {
            val t = st.titleIds.firstOrNull()?.let { s.title(it) }
            @Composable fun extra() {
                Row(Modifier.padding(top = 4.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) { AvailabilityTag(st.availability) }
                st.narration?.let { CosText(it, CosType.body(12, Cos.Muted), Modifier.padding(top = 4.dp)) }
            }
            if (t != null) IntelTitleRow(t, { nav.push(PhoneRoute.Detail(t.id)) }) { extra() }
            else Column(Modifier.fillMaxWidth().padding(vertical = 10.dp)) {
                CosText(st.title + (st.year?.let { "  $it" } ?: ""), CosType.body(15, Cos.Text, FontWeight.SemiBold))
                CosText(CulturalText.family(st.family), CosType.body(12, Cos.Muted))
                extra(); st.reason?.let { CosText(it, CosType.body(11, Cos.Dim), Modifier.padding(top = 2.dp)) }
            }
        }
    }
}

@Composable
fun CultureEntityScreen(r: PhoneRoute.CultureEntity, wide: Boolean) {
    val s = LocalSource.current; val nav = LocalNav.current
    val load = rememberIntel(r.id, s.homeState()) { s.cultural.entity(r.id) }
    Screen {
        IntelGate(load, "This entry") { e ->
            IntelHeading(e.kind.uppercase(), e.name, e.summary)
            ClaimRows(e.claims)
            if (e.works.isNotEmpty()) Label("Works", Modifier.padding(top = 16.dp, bottom = 4.dp))
            e.works.forEach { w ->
                val t = w.titleIds.firstOrNull()?.let { s.title(it) }
                if (t != null) IntelTitleRow(t, { nav.push(PhoneRoute.Detail(t.id)) }) { AvailabilityTag(w.availability, Modifier.padding(top = 4.dp)) }
                else Column(Modifier.padding(vertical = 8.dp)) {
                    CosText(w.title + (w.year?.let { "  $it" } ?: ""), CosType.body(15, Cos.Text, FontWeight.SemiBold))
                    CosText("${CulturalText.predicate(w.predicate)} · ${CulturalText.family(w.family)}", CosType.body(12, Cos.Muted))
                    AvailabilityTag(w.availability, Modifier.padding(top = 4.dp))
                }
            }
            CulturalCreditLine(e.credit)
        }
    }
}

/**
 * The Cultural context section on a title's Detail page. Renders nothing at all unless the Home answers with context
 * (Bridge on, a confirmed link, a title the member can see), so an off Bridge looks exactly like before.
 */
@Composable
fun CulturalContextSection(titleId: String, nav: PhoneNav) {
    val s = LocalSource.current
    val lang = remember { java.util.Locale.getDefault().toLanguageTag().takeIf { it.isNotBlank() && it != "und" } }
    val load = rememberIntel(titleId, s.homeState()) { s.cultural.context(titleId, lang) }
    val c = (load.state as? Intel.Ok)?.value ?: return
    Column(Modifier.fillMaxWidth().padding(top = 24.dp)) {
        Label("Cultural context", Modifier.padding(bottom = 6.dp), color = Cos.Accent)
        Label("About the work · published")
        CosText(listOfNotNull(c.originalTitle?.takeIf { it != c.workTitle }?.let { "Original title: $it" }, c.language?.let { "Language: $it" }, c.region?.let { "Region: $it" }).joinToString(" · ").ifBlank { c.workTitle },
            CosType.body(13, Cos.Muted), Modifier.padding(top = 4.dp))
        c.summary?.let { CosText(it, CosType.body(14, Cos.Text), Modifier.padding(top = 4.dp)) }
        if (c.altTitles.isNotEmpty()) CosText("Also known as " + c.altTitles.joinToString(", "), CosType.body(12, Cos.Muted), Modifier.padding(top = 4.dp))
        if (c.entities.isNotEmpty()) {
            Label("Context", Modifier.padding(top = 14.dp, bottom = 4.dp))
            c.entities.forEach { e ->
                CosText("${e.predicate?.let(CulturalText::predicate) ?: e.kind}: ${e.name}", CosType.body(14, Cos.Text),
                    Modifier.fillMaxWidth().heightIn(min = 44.dp).clickable(role = Role.Button) { nav.push(PhoneRoute.CultureEntity(e.id)) }.padding(vertical = 10.dp))
            }
        }
        ClaimRows(c.claims)
        if (c.appearsIn.isNotEmpty()) {
            Label("Appears in", Modifier.padding(top = 14.dp, bottom = 4.dp))
            c.appearsIn.forEach { p -> CosText(p.title, CosType.body(14, Cos.Text, FontWeight.Medium), Modifier.fillMaxWidth().heightIn(min = 44.dp).clickable(role = Role.Button) { nav.push(PhoneRoute.Pathway(p.id)) }.padding(vertical = 10.dp)) }
        }
        if (c.relatedElsewhere.isNotEmpty()) {
            Label("Related works elsewhere", Modifier.padding(top = 14.dp, bottom = 4.dp))
            c.relatedElsewhere.forEach { w ->
                CosText("${CulturalText.predicate(w.predicate)}: ${w.title}${w.year?.let { " ($it)" } ?: ""} · ${CulturalText.family(w.family)}" + if (w.creators.isNotEmpty()) " · ${w.creators.joinToString(", ")}" else "",
                    CosType.body(13, Cos.Text), Modifier.padding(vertical = 4.dp))
            }
        }
        Label("Linked by Helix", Modifier.padding(top = 14.dp, bottom = 4.dp))
        CosText("An administrator of this Home confirmed that this title is this published work." + if (c.canReviewLink) " If it is wrong, change it in Control on the web." else "", CosType.body(12, Cos.Muted))
        CulturalCreditLine(c.credit)
    }
}

/** Constellation: published works outside the member's libraries. A list, collapsed by default; nothing in it opens a title. */
@Composable
fun PublishedGroup(v: ConstellationView) {
    if (v.published.isEmpty()) return
    var open by remember(v) { mutableStateOf(false) }
    Column(Modifier.fillMaxWidth().padding(top = 16.dp)) {
        IntelChip("Published relationships (producer)", open) { open = !open }
        if (open) v.published.forEach { w ->
            Column(Modifier.padding(vertical = 6.dp)) {
                CosText("${w.label}${w.year?.let { "  $it" } ?: ""}", CosType.body(14, Cos.Text, FontWeight.Medium))
                CosText("${CulturalText.predicate(w.relation)} · ${w.toTitle} · ${CulturalText.family(w.family)}", CosType.body(12, Cos.Muted))
                AvailabilityTag(w.availability, Modifier.padding(top = 4.dp))
            }
        }
    }
}

/** Curator: the member's own switch for published context in suggestions. Rendered only while the Bridge is on. */
@Composable
fun CulturalSuggestionSwitch(publishedBy: String?, onChanged: () -> Unit) {
    val s = LocalSource.current; val scope = rememberCoroutineScope()
    var nonce by remember { mutableIntStateOf(0) }
    val load = rememberIntel(nonce, s.homeState()) { s.cultural.useInSuggestions() }
    val on = (load.state as? Intel.Ok)?.value ?: return
    var busy by remember { mutableStateOf(false) }
    IntelPanel(Modifier.fillMaxWidth().padding(bottom = 18.dp)) {
        Label(if (on) "Published context is on" else "Published context is off", color = Cos.Accent)
        CosText("Adds reasons from ${publishedBy ?: "the cultural publisher"} to suggestions. It never changes which titles are suggested. Nothing leaves your Home.",
            CosType.body(13, Cos.Muted), Modifier.padding(top = 8.dp, bottom = 12.dp))
        Key(if (on) "Turn off" else "Turn on", { scope.launch { busy = true; s.cultural.setUseInSuggestions(!on); busy = false; nonce++; onChanged() } },
            Modifier.fillMaxWidth(), enabled = !busy)
    }
}
