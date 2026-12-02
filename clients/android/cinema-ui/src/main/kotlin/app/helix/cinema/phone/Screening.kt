package app.helix.cinema.phone

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Pause
import androidx.compose.material.icons.filled.PlayArrow
import androidx.compose.material.icons.outlined.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.helix.cinema.*
import kotlinx.coroutines.delay

private fun clock(sec: Int): String { val h = sec / 3600; val m = sec % 3600 / 60; val s = sec % 60; return if (h > 0) "%d:%02d:%02d".format(h, m, s) else "%d:%02d".format(m, s) }

/**
 * Screening on the phone. PLAYBACK IS SIMULATED: a demonstration clock over a still frame, labelled as such.
 * The real Media3 engine, MediaVault and progress synchronisation are not touched by this campaign stage.
 */
@Composable
fun PlayerScreen(r: PhoneRoute.Player, wide: Boolean) {
    val s = LocalSource.current; val nav = LocalNav.current; val top = LocalTopInset.current
    val t = s.title(r.id) ?: return
    val total = t.runtimeMin * 60
    val start = ((s.progress(t.id)?.fraction ?: 0f) * total).toInt()
    var pos by remember { mutableIntStateOf(start) }
    var playing by remember { mutableStateOf(!r.fail) }
    var ui by remember { mutableStateOf(r.ui) }
    var fail by remember { mutableStateOf(r.fail) }
    var sheet by remember { mutableStateOf(r.sheet) }
    val landscape = LocalLandscapeRequest.current
    DisposableEffect(Unit) { landscape(true); onDispose { landscape(false) } }
    val svc = LocalCinemaServices.current
    LaunchedEffect(playing, fail) { while (playing && !fail && pos < total) { svc.playbackTick(); pos++ } }
    LaunchedEffect(ui, playing, sheet) { if (ui && playing && sheet == null) { svc.controlsIdle(); ui = false } }
    val frac = pos.toFloat() / total
    Box(Modifier.fillMaxSize().background(tint(t.hue)).clickable(indication = null, interactionSource = remember { androidx.compose.foundation.interaction.MutableInteractionSource() }) { ui = !ui }) {
        Stage(t, Modifier.fillMaxSize(), cardTop = 70.dp, cardWidthFraction = .5f)
        if (ui) {
            Box(Modifier.fillMaxSize().background(Brush.verticalGradient(0f to Color(0xB3000000), .3f to Color.Transparent, .54f to Color.Transparent, 1f to Color(0xE6000000))))
            Row(Modifier.align(Alignment.TopStart).fillMaxWidth().padding(horizontal = 20.dp).padding(top = 14.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                BackKey(size = 48)
                Column(Modifier.weight(1f)) {
                    CosText(t.title + (s.progress(t.id)?.episode?.let { " · S${it.first} E${it.second}" } ?: ""), CosType.body(16, Cos.Text, FontWeight.SemiBold), maxLines = 1)
                    Row(Modifier.padding(top = 2.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) { Box(Modifier.size(6.dp).background(if (nav.online) Cos.Ok else Cos.Attn, CircleShape)); CosText((if (nav.online) "This Home" else "On this phone") + " · " + t.quality, CosType.mono.copy(fontSize = 10.sp)) }
                }
                Box(Modifier.border(1.dp, Cos.Line, RoundedCornerShape(2.dp)).padding(6.dp, 4.dp)) { CosText("PLAYBACK SIMULATED", CosType.label.copy(fontSize = 9.sp, letterSpacing = .9.sp)) }
            }
            Row(Modifier.align(Alignment.Center), horizontalArrangement = Arrangement.spacedBy(28.dp), verticalAlignment = Alignment.CenterVertically) {
                SeekKey("−10", "Back 10 seconds") { pos = maxOf(0, pos - 10) }
                Box(Modifier.size(88.dp, 72.dp).background(Cos.Accent, RoundedCornerShape(2.dp)).semantics { contentDescription = if (playing) "Pause" else "Play" }.clickable(role = Role.Button) { playing = !playing }, contentAlignment = Alignment.Center) { Glyph(if (playing) Icons.Filled.Pause else Icons.Filled.PlayArrow, 30.dp, Cos.OnAccent) }
                SeekKey("+10", "Forward 10 seconds") { pos = minOf(total, pos + 10) }
            }
            Column(Modifier.align(Alignment.BottomStart).fillMaxWidth().navigationBarsPadding().padding(horizontal = 20.dp).padding(bottom = 14.dp)) {
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                    CosText(clock(pos), CosType.body(12, Cos.Text, FontWeight.Medium))
                    Box(Modifier.weight(1f).height(36.dp).pointerInput(total) { detectTapGestures { o -> pos = (o.x / size.width * total).toInt() } }, contentAlignment = Alignment.CenterStart) { Thread(frac, ThreadState.Saved, Modifier.fillMaxWidth(), large = true, showWords = false) }
                    CosText("−" + clock(total - pos), CosType.body(12, Cos.Muted, FontWeight.Medium))
                }
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp, Alignment.End)) {
                    listOf(Triple(Icons.Outlined.GraphicEq, "Audio", "audio"), Triple(Icons.Outlined.Subtitles, "Subtitles", "subs"), Triple(Icons.Outlined.Tune, "Quality", "quality"), Triple(Icons.Outlined.Cast, "Source", "source")).forEach { (ic, l, k) ->
                        Row(Modifier.height(48.dp).background(Color(0x99050506), RoundedCornerShape(2.dp)).border(1.dp, Cos.Line, RoundedCornerShape(2.dp)).clickable(role = Role.Button) { sheet = k }.padding(horizontal = 14.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) { Glyph(ic, 18.dp); CosText(l, CosType.body(13, Cos.Text, FontWeight.SemiBold)) }
                    }
                }
            }
        }
        if (fail) Column(Modifier.align(Alignment.Center).widthIn(max = 460.dp).fillMaxWidth(.8f).background(Cos.Panel, RoundedCornerShape(3.dp)).border(1.dp, Cos.AttnLine, RoundedCornerShape(3.dp)).padding(18.dp)) {
            CosText("PLAYBACK STOPPED", CosType.label.copy(color = Cos.Attn, fontSize = 10.sp, letterSpacing = 1.2.sp))
            CosText("Your Home stopped answering at ${clock(pos)}.", CosType.body(17, Cos.Text, FontWeight.Medium), Modifier.padding(top = 8.dp))
            CosText("A copy of the same cut is available from Okafor Home. Your place is kept.", CosType.body(13, Cos.Muted), Modifier.padding(top = 6.dp))
            Row(Modifier.padding(top = 14.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Key("Keep waiting", { fail = false; playing = true }, Modifier.weight(1f), height = 48.dp, textSize = 13)
                Key("Continue from Okafor Home", { fail = false; playing = true }, Modifier.weight(2f), KeyVariant.Primary, 48.dp, textSize = 13)
            }
        }
        sheet?.let { k -> SideMenu(k, t, onClose = { sheet = null }, onConnect = { nav.push(PhoneRoute.Remote(t.id)) }) }
    }
}

@Composable private fun SeekKey(label: String, desc: String, onClick: () -> Unit) =
    Box(Modifier.size(64.dp).background(Color(0x99050506), RoundedCornerShape(2.dp)).border(1.dp, Cos.Line, RoundedCornerShape(2.dp)).semantics { contentDescription = desc }.clickable(role = Role.Button, onClick = onClick), contentAlignment = Alignment.Center) { CosText(label, CosType.mono.copy(fontSize = 14.sp, color = Cos.Text, fontWeight = FontWeight.Medium)) }

@Composable
private fun SideMenu(kind: String, t: CinemaTitle, onClose: () -> Unit, onConnect: () -> Unit) {
    val (title, rows) = when (kind) {
        "audio" -> "Audio" to listOf(t.audio, "Commentary · Stereo")
        "subs" -> "Subtitles" to listOf("Off", "English", "English (SDH)")
        "quality" -> "Quality" to listOf("Auto", "Original · ${t.quality}", "High · 1080p", "Balanced · 720p")
        else -> "Source" to listOf("This Home · ${t.quality}", "Okafor Home · same cut · 1080p")
    }
    var sel by remember(kind) { mutableIntStateOf(0) }
    Box(Modifier.fillMaxSize().background(Color(0x66000000)).clickable(indication = null, interactionSource = remember { androidx.compose.foundation.interaction.MutableInteractionSource() }, onClick = onClose)) {
        Column(Modifier.align(Alignment.CenterEnd).fillMaxHeight().width(340.dp).background(Cos.Panel).border(1.dp, Cos.Line).clickable(indication = null, interactionSource = remember { androidx.compose.foundation.interaction.MutableInteractionSource() }) {}.padding(20.dp)) {
            Label(title); Spacer(Modifier.height(10.dp))
            rows.forEachIndexed { i, r -> Row(Modifier.fillMaxWidth().heightIn(min = 52.dp).clickable(role = Role.RadioButton) { sel = i }, verticalAlignment = Alignment.CenterVertically) {
                CosText(r, CosType.body(15, if (sel == i) Cos.Text else Cos.Muted, if (sel == i) FontWeight.SemiBold else FontWeight.Normal), Modifier.weight(1f)); if (sel == i) Glyph(Icons.Outlined.Check, 18.dp, Cos.Accent) }; HRule() }
            if (kind == "source") Key("Play on a television…", onConnect, Modifier.fillMaxWidth().padding(top = 16.dp), height = 48.dp, icon = { Glyph(Icons.Outlined.Cast, 18.dp) }, textSize = 13)
        }
    }
}

/** Helix Connect remote: this phone controls a television. Simulated receiver. */
@Composable
fun RemoteScreen(r: PhoneRoute.Remote, wide: Boolean) {
    val s = LocalSource.current; val nav = LocalNav.current
    val t = s.title(r.id) ?: return
    var phase by remember { mutableStateOf("connecting") } // connecting | live | lost
    var playing by remember { mutableStateOf(true) }
    val total = t.runtimeMin * 60
    var pos by remember { mutableIntStateOf(((s.progress(t.id)?.fraction ?: 0f) * total).toInt()) }
    val svc = LocalCinemaServices.current
    LaunchedEffect(phase) { if (phase == "connecting") { svc.connectHandshake(); phase = "live" } }
    LaunchedEffect(phase, playing) { while (phase == "live" && playing) { svc.playbackTick(); pos++ } }
    val kc = when (phase) { "lost" -> Cos.Attn; else -> Cos.Accent }
    Box(Modifier.fillMaxSize().background(tint(t.hue))) {
        Stage(t, Modifier.fillMaxSize(), dim = .35f, cardTop = LocalTopInset.current + 56.dp, cardWidthFraction = 1f)
        Box(Modifier.fillMaxSize().background(Brush.verticalGradient(0f to Cos.Bg.copy(alpha = .6f), .7f to Cos.Bg)))
        Column(Modifier.fillMaxSize().systemBarsPaddingCompat().padding(24.dp).widthIn(max = 560.dp).align(Alignment.Center)) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) { Glyph(Icons.Outlined.Cast, 16.dp, kc); CosText(when (phase) { "connecting" -> "CONNECTING TO LIVING ROOM TV"; "live" -> "PLAYING ON LIVING ROOM TV"; else -> "CONNECTION LOST" }, CosType.label.copy(color = kc, fontSize = 10.sp, letterSpacing = 1.2.sp)) }
            Spacer(Modifier.weight(1f))
            CosText(t.title, CosType.display(44))
            CosText(when (phase) { "connecting" -> "Asking the television to start. This phone stays the remote."; "live" -> "The television is playing from your Home. Use this phone to control it."; else -> "This phone can’t reach the television. It may have gone to sleep or left the network. Your place is kept." }, CosType.body(14, Cos.Muted), Modifier.padding(top = 10.dp))
            if (phase == "live") {
                Thread(pos.toFloat() / total, ThreadState.Saved, Modifier.padding(top = 28.dp), large = true, showWords = false)
                Row(Modifier.fillMaxWidth().padding(top = 10.dp)) { CosText(clock(pos), CosType.body(12, Cos.Text, FontWeight.Medium), Modifier.weight(1f)); CosText("−" + clock(total - pos), CosType.body(12, Cos.Muted, FontWeight.Medium)) }
                Row(Modifier.fillMaxWidth().padding(top = 22.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    Key("−10", { pos = maxOf(0, pos - 10) }, Modifier.weight(1f), height = 72.dp, textSize = 16)
                    Box(Modifier.weight(1.4f).height(72.dp).background(Cos.Accent, RoundedCornerShape(2.dp)).semantics { contentDescription = "Play or pause" }.clickable(role = Role.Button) { playing = !playing }, contentAlignment = Alignment.Center) { Glyph(if (playing) Icons.Filled.Pause else Icons.Filled.PlayArrow, 28.dp, Cos.OnAccent) }
                    Key("+10", { pos = minOf(total, pos + 10) }, Modifier.weight(1f), height = 72.dp, textSize = 16)
                }
            }
            Column(Modifier.padding(top = 22.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Key(when (phase) { "lost" -> "Play on this phone instead"; else -> "Continue on this phone" }, { nav.replace(PhoneRoute.Player(t.id)) }, Modifier.fillMaxWidth(), height = 54.dp, textSize = 15)
                if (phase == "live") Box(Modifier.fillMaxWidth().height(44.dp).border(1.dp, Cos.Line, RoundedCornerShape(2.dp)).clickable { phase = "lost" }, contentAlignment = Alignment.Center) { CosText("DEMO · LOSE CONNECTION", CosType.mono.copy(letterSpacing = .7.sp, fontSize = 11.sp)) }
                if (phase == "lost") Key("Keep waiting", { phase = "connecting" }, Modifier.fillMaxWidth(), KeyVariant.Text, 48.dp)
                Key("Back", { nav.back() }, Modifier.fillMaxWidth(), KeyVariant.Text, 44.dp)
            }
        }
    }
}

@Composable private fun Modifier.systemBarsPaddingCompat() = this.then(Modifier.padding(top = LocalTopInset.current))
