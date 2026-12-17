package app.helix.cinema.phone

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.text.drawText
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import app.helix.cinema.*
import kotlin.math.hypot

/** Constellations home: themes found in the titles the member can see, each with its count. */
@Composable
fun ThemesScreen(wide: Boolean) {
    val s = LocalSource.current; val nav = LocalNav.current
    Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(top = LocalTopInset.current + 8.dp).padding(horizontal = 20.dp).padding(bottom = 28.dp)) {
        BackKey(Modifier.offset(x = (-8).dp))
        IntelHeading("DISCOVER", "Constellations", "Themes found in the descriptions of titles you can see. They are inferred from wording, so each one shows its evidence.")
        if (!LocalIntelCaps.current.constellations) { Unavailable("Constellations are off", "An administrator has not turned on Helix Intelligence for this Home. Search and your library work as before.", Modifier.padding(top = 24.dp)); return@Column }
        val load = rememberIntel(s.homeState()) { s.intelligence.themes() }
        IntelGate(load, "Constellations") { themes ->
            if (themes.isEmpty()) Unavailable("No themes yet", "Helix is still reading your library, or the titles have little description to read.", Modifier.padding(top = 24.dp))
            else {
                val cols = if (wide) 2 else 1
                themes.chunked(cols).forEach { row ->
                    Row(Modifier.fillMaxWidth().padding(bottom = 8.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        row.forEach { t -> IntelPanel(Modifier.weight(1f).heightIn(min = 84.dp).clickable(role = Role.Button) { nav.push(PhoneRoute.Constellation("theme:${t.id}")) }) {
                            CosText(t.label, CosType.body(17, Cos.Text, FontWeight.Medium))
                            CosText("${t.count} ${if (t.count == 1) "title" else "titles"} · ${t.definition}", CosType.body(12, Cos.Muted), Modifier.padding(top = 4.dp))
                        } }
                        repeat(cols - row.size) { Spacer(Modifier.weight(1f)) }
                    }
                }
            }
        }
    }
}

/**
 * One constellation: a title, theme or creator at the centre and the Home's evidence-backed connections around it.
 * The list is the primary, fully accessible view (and the default on phones); the map is a bounded visual alternative.
 * Selecting a connection opens the Inspector: relation, provenance, the Home's explanation and the verbatim evidence.
 */
@Composable
fun ConstellationScreen(r: PhoneRoute.Constellation, wide: Boolean) {
    val s = LocalSource.current; val nav = LocalNav.current
    val load = rememberIntel(r.focus, s.homeState()) { s.intelligence.constellation(r.focus) }
    Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(top = LocalTopInset.current + 8.dp).padding(horizontal = 20.dp).padding(bottom = 28.dp)) {
        BackKey(Modifier.offset(x = (-8).dp))
        IntelGate(load, "Connections") { v -> ConstellationBody(v, wide) }
    }
}

@Composable
private fun ConstellationBody(v: ConstellationView, wide: Boolean) {
    val s = LocalSource.current; val nav = LocalNav.current
    var off by remember(v) { mutableStateOf(setOf<String>()) }
    var view by remember(v) { mutableStateOf(if (wide) "map" else "list") }
    var selected by remember(v) { mutableStateOf<String?>(null) }
    val kind = when (v.focus.type) { "title" -> "TITLE"; "theme" -> "THEME"; else -> "CREATOR" }
    val present = v.edges.map { it.relation }.distinct()
    val shownEdges = v.edges.filter { it.relation !in off }
    val byId = (v.nodes + v.focus).associateBy { it.id }
    fun other(e: ConstEdge) = byId[if (e.from == v.focus.id) e.to else e.from]
    val split = wide && androidx.compose.ui.platform.LocalConfiguration.current.screenWidthDp >= 840
    @Composable fun header() {
        IntelHeading("CONSTELLATION · $kind", v.focus.label + (v.focus.year?.let { "  $it" } ?: ""), v.focus.definition)
        if (v.focus.type != "title" && v.focus.count != null) IntelNote("${v.focus.count} ${if (v.focus.count == 1) "title" else "titles"} you can see")
        v.notices.forEach { n -> IntelText.constellationNotice[n]?.let { IntelNote(it) } }
        if (v.truncated) IntelNote("Showing the strongest connections. More exist.")
        if (v.unavailable.isNotEmpty()) IntelNote("Not available from this library’s metadata: ${v.unavailable.joinToString(", ") { it.replace('_', ' ') }}.")
    }
    @Composable fun controls() {
        // One row: how to look (List, Map) then what to show (one chip per kind of connection).
        Row(Modifier.horizontalScroll(rememberScrollState()).padding(top = 10.dp), horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
            IntelChip("List", view == "list") { view = "list" }
            IntelChip("Map", view == "map") { view = "map" }
            Box(Modifier.width(1.dp).height(28.dp).background(Cos.Line))
            present.forEach { rel -> IntelChip(IntelText.relationLabel(rel), rel !in off) { off = if (rel in off) off - rel else off + rel } }
        }
    }
    val sel = shownEdges.firstOrNull { e -> other(e)?.id == selected }
    @Composable fun mainView() = if (view == "map") ConstellationMap(v, shownEdges, selected) { selected = it } else ConnectionList(v, shownEdges, ::other, selected) { selected = it }
    if (v.edges.isEmpty()) { header(); PublishedGroup(v); return }
    // Wide screens: the map is the stage. Context on the left, the Inspector on the right, nothing pushes the map below the fold.
    if (split) Row(Modifier.fillMaxWidth().padding(top = 4.dp), horizontalArrangement = Arrangement.spacedBy(20.dp)) {
        Column(Modifier.width(300.dp)) { header(); controls(); PublishedGroup(v) }
        Column(Modifier.weight(1f)) { mainView() }
        Column(Modifier.width(320.dp)) { Inspector(sel, sel?.let(::other), v, s, nav) { selected = null } }
    } else Column { header(); controls(); Column(Modifier.padding(top = 14.dp)) { mainView(); Inspector(sel, sel?.let(::other), v, s, nav) { selected = null }; PublishedGroup(v) } }
}

/** The accessible list alternative: grouped by relation, every connection with its provenance and explanation. */
@Composable
private fun ConnectionList(v: ConstellationView, edges: List<ConstEdge>, other: (ConstEdge) -> ConstNode?, selected: String?, onSelect: (String?) -> Unit) {
    val s = LocalSource.current
    edges.groupBy { it.relation }.forEach { (rel, group) ->
        Label(IntelText.relationLabel(rel), Modifier.padding(top = 16.dp, bottom = 4.dp))
        group.sortedByDescending { it.strength }.forEach { e ->
            val n = other(e) ?: return@forEach
            val t = n.titleId?.let { s.title(it) }
            val on = selected == n.id
            Column(Modifier.fillMaxWidth().background(if (on) Cos.Fill else Color.Transparent).clickable(role = Role.Button, onClickLabel = "Show why") { onSelect(if (on) null else n.id) }.padding(vertical = 10.dp, horizontal = 4.dp)) {
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    CosText(n.label + (n.year?.let { " ($it)" } ?: ""), CosType.body(15, Cos.Text, FontWeight.SemiBold), Modifier.weight(1f, fill = false), maxLines = 2)
                    ProvenanceChip(IntelText.provenance(e.provenance))
                }
                CosText(e.explanation, CosType.body(12, Cos.Muted), Modifier.padding(top = 4.dp))
                if (t == null && n.type == "title") CosText("Not loaded on this device yet", CosType.body(11, Cos.Dim))
            }
        }
    }
}

/** Bounded map. Taps select; the Inspector says everything the map shows, so nothing is conveyed by position or colour alone. */
@Composable
private fun ConstellationMap(v: ConstellationView, edges: List<ConstEdge>, selected: String?, onSelect: (String?) -> Unit) {
    val d = LocalDensity.current
    val measurer = androidx.compose.ui.text.rememberTextMeasurer()
    val shownIds = edges.flatMap { listOf(it.from, it.to) }.toSet()
    val nodes = v.nodes.filter { it.id in shownIds }
    BoxWithConstraints(Modifier.fillMaxWidth()) {
        val side = minOf(maxWidth, 620.dp)
        val px = with(d) { side.toPx() }; val gap = with(d) { 62.dp.toPx() }
        val placed = remember(v, edges, px) { ConstellationLayout.place(v.focus, nodes, edges, px, gap) }
        val omitted = ConstellationLayout.omitted(nodes, v.focus, placed)
        val summary = "Map of ${placed.size - 1} connections to ${v.focus.label}. The list view has the same connections as text."
        Column(Modifier.fillMaxWidth(), horizontalAlignment = Alignment.CenterHorizontally) {
            Canvas(Modifier.size(side).semantics { contentDescription = summary }.pointerInput(placed) {
                detectTapGestures { tap ->
                    val hit = placed.drop(1).minByOrNull { hypot(it.x - tap.x, it.y - tap.y) }?.takeIf { hypot(it.x - tap.x, it.y - tap.y) <= gap / 2 + 6 }
                    onSelect(hit?.node?.id)
                }
            }) {
                val c = Offset(size.width / 2, size.height / 2)
                placed.drop(1).forEach { p ->
                    val strong = p.edge?.band == "strong"
                    drawLine(if (p.node.id == selected) Cos.Accent else Color(0x33FFFFFF), c, Offset(p.x, p.y), strokeWidth = (if (strong) 2.dp else 1.dp).toPx())
                }
                placed.forEach { p ->
                    val isFocus = p.ring < 0; val sel = p.node.id == selected
                    val r = (if (isFocus) 14.dp else 8.dp).toPx()
                    val col = when { isFocus -> Cos.Accent; p.node.type == "theme" -> Cos.Remote; p.node.type == "creator" -> Cos.Ok; else -> Cos.Text }
                    // Provenance is a shape cue too: inferred links are hollow squares, facts are filled.
                    val hollow = p.edge?.provenance?.let { it != Provenance.Fact } == true
                    if (hollow) drawRect(col, Offset(p.x - r, p.y - r), Size(r * 2, r * 2), style = Stroke(2.dp.toPx())) else drawRect(col, Offset(p.x - r, p.y - r), Size(r * 2, r * 2))
                    // Every node is named on the map: label outward from the centre, two lines at most, in the node's own column.
                    val up = p.y < size.height / 2 - 1f
                    val lay = measurer.measure(androidx.compose.ui.text.AnnotatedString(p.node.label), CosType.body(if (isFocus) 12 else 11, if (sel || isFocus) Cos.Text else Cos.Muted, FontWeight.Medium),
                        overflow = androidx.compose.ui.text.style.TextOverflow.Ellipsis, maxLines = 2, constraints = androidx.compose.ui.unit.Constraints(maxWidth = (if (isFocus) gap * 1.8f else gap).toInt()))
                    val lx = (p.x - lay.size.width / 2f).coerceIn(0f, size.width - lay.size.width)
                    val ly = if (isFocus) p.y + r + 4.dp.toPx() else if (up) p.y - r - 4.dp.toPx() - lay.size.height else p.y + r + 4.dp.toPx()
                    drawText(lay, topLeft = Offset(lx, ly.coerceIn(0f, size.height - lay.size.height)))
                    if (sel) drawRect(Cos.Accent, Offset(p.x - r - 4.dp.toPx(), p.y - r - 4.dp.toPx()), Size((r + 4.dp.toPx()) * 2, (r + 4.dp.toPx()) * 2), style = Stroke(1.dp.toPx()))
                }
            }
            Row(Modifier.padding(top = 8.dp), horizontalArrangement = Arrangement.spacedBy(14.dp)) {
                CosText("■ fact  □ inferred", CosType.body(11, Cos.Dim)); CosText("white title · blue theme · green creator", CosType.body(11, Cos.Dim))
            }
            if (omitted > 0) IntelNote("$omitted more connections are in the list view.")
        }
    }
}

/** Why this connection exists: relation, provenance, the Home’s explanation, verbatim evidence, and where it leads. */
@Composable
private fun Inspector(e: ConstEdge?, n: ConstNode?, v: ConstellationView, s: CinemaSource, nav: PhoneNav, onClose: () -> Unit) {
    if (e == null || n == null) { if (n == null) IntelNote("Select a connection to see why it is there."); return }
    IntelPanel(Modifier.fillMaxWidth().padding(top = 12.dp), Cos.Inspector) {
        Label("Inspector", color = Cos.Accent)
        CosText(n.label, CosType.title(22), Modifier.padding(top = 6.dp))
        Row(Modifier.padding(top = 8.dp), horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
            ProvenanceChip(IntelText.provenance(e.provenance)); CosText(IntelText.relationLabel(e.relation) + " · " + e.band, CosType.body(12, Cos.Muted))
        }
        CosText(e.explanation, CosType.body(14, Cos.Text), Modifier.padding(top = 10.dp))
        CosText(IntelText.provenanceLong(e.provenance), CosType.body(12, Cos.Dim), Modifier.padding(top = 6.dp))
        EvidenceDisclosure(e.evidence)
        Row(Modifier.padding(top = 14.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            val titleId = n.titleId
            if (titleId != null && s.title(titleId) != null) Key("Open title", { nav.push(PhoneRoute.Detail(titleId)) }, variant = KeyVariant.Primary)
            if (n.type != "title") Key("Explore ${n.label}", { nav.push(PhoneRoute.Constellation(n.id)) })
            else if (titleId != null) Key("Explore from here", { nav.push(PhoneRoute.Constellation("title:$titleId")) })
            Key("Close", onClose, variant = KeyVariant.Text)
        }
    }
}
