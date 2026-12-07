package app.helix.cinema.phone

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.ChevronRight
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import app.helix.cinema.*

/** What the Home has said it can do. Refreshed when the Home becomes reachable; [IntelCaps.OFF] until then and in review builds. */
val LocalIntelCaps = staticCompositionLocalOf { IntelCaps.OFF }

/** A load of one Home answer, keyed so it reloads when [key] changes. [reload] runs it again (Try again). */
class IntelLoad<T>(val state: Intel<T>?, val reload: () -> Unit)

@Composable
fun <T> rememberIntel(vararg keys: Any?, block: suspend () -> Intel<T>): IntelLoad<T> {
    var state by remember(*keys) { mutableStateOf<Intel<T>?>(null) }
    var nonce by remember(*keys) { mutableIntStateOf(0) }
    LaunchedEffect(*keys, nonce) { state = null; state = block() }
    return remember(state) { IntelLoad(state) { nonce++ } }
}

/** Lets a screen show the right honest state for any non-success answer. Returns the value when there is one. */
@Composable
fun <T> IntelGate(load: IntelLoad<T>, what: String, back: Boolean = true, content: @Composable (T) -> Unit) {
    when (val s = load.state) {
        null -> Column(Modifier.fillMaxWidth().padding(vertical = 56.dp), horizontalAlignment = Alignment.CenterHorizontally) {
            Spinner(Modifier); CosText("Looking through your library…", CosType.body(13, Cos.Muted), Modifier.padding(top = 14.dp).semantics { liveRegion = LiveRegionMode.Polite })
        }
        is Intel.Ok -> content(s.value)
        is Intel.Off -> Unavailable("$what is off", s.why, Modifier.padding(top = 32.dp))
        is Intel.Failed -> Unavailable(if (s.missing) "That isn’t here" else "$what couldn’t load", s.why, Modifier.padding(top = 32.dp), if (s.missing) null else "Try again" to load.reload)
    }
}

@Composable fun IntelHeading(kicker: String, title: String, body: String? = null) = Column(Modifier.padding(top = 4.dp, bottom = 6.dp)) {
    Label(kicker, color = Cos.Accent)
    CosText(title, CosType.title(32), Modifier.padding(top = 6.dp).semantics { heading() })
    if (body != null) CosText(body, CosType.body(14, Cos.Muted), Modifier.padding(top = 8.dp))
}

/** An honest note from the Home, announced politely by assistive tech. */
@Composable fun IntelNote(text: String, modifier: Modifier = Modifier) =
    CosText(text, CosType.body(13, Cos.Muted), modifier.padding(vertical = 6.dp).semantics { liveRegion = LiveRegionMode.Polite })

/** FACT / ADMIN-CONFIRMED / INFERRED / SIMILARITY chip. Provenance is always visible, never implied by colour alone.
 *  Facts and administrator-confirmed links are settled; inferences and similarity scores are suggestions and are drawn amber. */
@Composable fun ProvenanceChip(label: String, modifier: Modifier = Modifier) {
    val fact = label == "FACT" || label == "ADMIN-CONFIRMED"
    Box(modifier.border(1.dp, if (fact) Cos.Line else Cos.AttnLine, RoundedCornerShape(2.dp)).background(if (fact) Cos.Fill else Cos.AttnFill, RoundedCornerShape(2.dp)).padding(horizontal = 6.dp, vertical = 2.dp)) {
        CosText(label, CosType.label.copy(fontSize = androidx.compose.ui.unit.TextUnit(10f, androidx.compose.ui.unit.TextUnitType.Sp)), color = if (fact) Cos.Muted else Cos.Attn)
    }
}

/** "Show the wording": the verbatim text a statement rests on. Collapsed by default. */
@Composable fun EvidenceDisclosure(evidence: List<Evidence>, label: String = "Show the wording") {
    if (evidence.isEmpty()) return
    var open by remember { mutableStateOf(false) }
    Column {
        CosText(if (open) "Hide the wording" else label, CosType.body(12, Cos.Muted, FontWeight.Medium), Modifier.heightIn(min = 32.dp).clickable(role = Role.Button) { open = !open }.padding(top = 6.dp))
        if (open) evidence.forEach { e ->
            Row(Modifier.padding(top = 4.dp)) {
                Box(Modifier.width(2.dp).heightIn(min = 18.dp).background(Cos.Line))
                Column(Modifier.padding(start = 10.dp)) {
                    CosText("“${e.snippet}”", CosType.body(12, Cos.Text))
                    CosText(IntelText.fieldLabel(e.field).replaceFirstChar { it.uppercase() }, CosType.body(11, Cos.Dim))
                }
            }
        }
    }
}

/** A title row in the same shape as Explore results, with optional explanation lines beneath. */
@Composable fun IntelTitleRow(t: CinemaTitle, onClick: () -> Unit, modifier: Modifier = Modifier, extra: @Composable ColumnScope.() -> Unit = {}) {
    Column(modifier.fillMaxWidth()) {
        Row(Modifier.fillMaxWidth().heightIn(min = 68.dp).clickable(role = Role.Button, onClick = onClick).padding(vertical = 8.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(14.dp)) {
            Box(Modifier.width(92.dp).aspectRatio(16f / 9f).clip(RoundedCornerShape(2.dp)).background(tint(t.hue))) { ArtImage(t.art.thumb, Modifier.fillMaxSize(), decodeWidth = 320) }
            Column(Modifier.weight(1f)) {
                CosText(t.title, CosType.body(15, Cos.Text, FontWeight.SemiBold), maxLines = 1)
                CosText(facts(t.yearLabel(), t.genre), CosType.body(12, Cos.Muted))
                extra()
            }
            Glyph(Icons.Outlined.ChevronRight, 20.dp, Cos.Muted)
        }
        Box(Modifier.fillMaxWidth().height(1.dp).background(Color(0x0FFFFFFF)))
    }
}

/** A toggle chip used for modes and filters. 44dp tall for touch; pressed state is announced, not colour-only. */
@Composable fun IntelChip(label: String, on: Boolean, modifier: Modifier = Modifier, enabled: Boolean = true, onClick: () -> Unit) {
    Box(modifier.heightIn(min = 44.dp).clip(RoundedCornerShape(2.dp)).background(if (on) Cos.Accent else Color(0x80050506), RoundedCornerShape(2.dp))
        .border(1.dp, if (on) Cos.Accent else Cos.Line, RoundedCornerShape(2.dp))
        .clickable(enabled = enabled, role = Role.Tab, onClickLabel = label, onClick = onClick)
        .semantics { contentDescription = if (on) "$label, selected" else label }.padding(horizontal = 14.dp), contentAlignment = Alignment.Center) {
        CosText(label, CosType.body(13, if (on) Cos.OnAccent else if (enabled) Cos.Text else Cos.Dim, FontWeight.SemiBold))
    }
}

/** A panel with its own inner padding (Panel itself draws only the frame). */
@Composable fun IntelPanel(modifier: Modifier = Modifier, color: Color = Cos.Panel, content: @Composable ColumnScope.() -> Unit) =
    Panel(modifier, color) { Column(Modifier.fillMaxWidth().padding(14.dp), content = content) }

/** A static tag (not a control): what Helix understood from a question. */
@Composable fun IntelTag(label: String, modifier: Modifier = Modifier) =
    Box(modifier.border(1.dp, Cos.Line, RoundedCornerShape(2.dp)).background(Cos.Fill, RoundedCornerShape(2.dp)).padding(horizontal = 10.dp, vertical = 6.dp)) {
        CosText(label, CosType.body(12, Cos.Text, FontWeight.Medium))
    }
