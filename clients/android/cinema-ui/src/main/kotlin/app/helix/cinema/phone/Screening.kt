package app.helix.cinema.phone

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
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
import kotlinx.coroutines.launch

internal fun clockMs(ms: Long): String { val sec = (ms / 1000).toInt(); val h = sec / 3600; val m = sec % 3600 / 60; val s = sec % 60; return if (h > 0) "%d:%02d:%02d".format(h, m, s) else "%d:%02d".format(m, s) }

/**
 * Screening on the phone. The picture, clock, tracks, progress saving and recovery come from [LocalScreening]: in
 * production the Wave VI Media3 player, in review builds a labelled demonstration. Without one, the screen says that
 * playback is not available here instead of pretending.
 */
@Composable
fun PlayerScreen(r: PhoneRoute.Player, wide: Boolean) {
    val s = LocalSource.current; val nav = LocalNav.current
    val t = s.title(r.id)
    val screening = LocalScreening.current
    val landscape = LocalLandscapeRequest.current
    DisposableEffect(Unit) { landscape(true); onDispose { landscape(false) } }
    // A downloaded copy plays without the Home: its own record names it when the library cannot be loaded.
    val copy = LocalOffline.current?.itemFor(r.play ?: r.id)?.takeIf { it.status == OfflineStatus.Available }
    val name = t?.title ?: copy?.title
    if (screening == null || name == null) {
        BackHandler { nav.back() }
        Column(Modifier.fillMaxSize().background(Cos.Bg).padding(top = LocalTopInset.current + 8.dp).padding(horizontal = 20.dp)) {
            BackKey(size = 48)
            Unavailable("Playback isn’t available here", if (screening == null) "This build has no player." else "This title could not be loaded from your Home.", Modifier.padding(top = 40.dp))
        }
        return
    }
    // A series opened from a lane names no episode: play the one it resumes at, once its episodes are loaded.
    val playId = r.play ?: t?.playTarget(s.progress(r.id)) ?: if (t == null) r.id else null
    if (playId == null) {
        BackHandler { nav.back() }
        LaunchedEffect(r.id) { s.ensureTitle(r.id) }
        val waited by produceState(false, r.id) { kotlinx.coroutines.delay(10_000); value = true }
        Box(Modifier.fillMaxSize().background(Color.Black)) {
            if (!waited) Spinner(Modifier.align(Alignment.Center))
            else Column(Modifier.padding(top = LocalTopInset.current + 8.dp).padding(horizontal = 20.dp)) { BackKey(size = 48); Unavailable("Nothing to play yet", "This series has no episodes your Home can play.", Modifier.padding(top = 40.dp)) }
        }
        return
    }
    val ss = screening.session(playId, r.id, r.startSeconds)
    val scope = rememberCoroutineScope()
    var leaving by remember { mutableStateOf(false) }
    val leave: () -> Unit = { if (!leaving) { leaving = true; scope.launch { runCatching { ss.finish() }; s.refreshProgress(r.id); nav.back() } } }
    BackHandler { leave() }
    LaunchedEffect(ss.closed) { if (ss.closed) leave() }
    var ui by remember { mutableStateOf(r.ui) }
    var sheet by remember { mutableStateOf(r.sheet) }
    val svc = LocalCinemaServices.current
    LaunchedEffect(ss) { ss.begin() }
    val phase = ss.phase
    val playing = (phase as? ScreeningPhase.Active)?.playing == true
    LaunchedEffect(ui, playing, sheet) { if (ui && playing && sheet == null) { svc.controlsIdle(); ui = false } }
    val total = ss.durationMs.coerceAtLeast(0)
    val pos = ss.positionMs.coerceIn(0, if (total > 0) total else Long.MAX_VALUE)
    val frac = if (total > 0) pos.toFloat() / total else 0f
    val episode = s.progress(r.id)?.episode
    Box(Modifier.fillMaxSize().background(Color.Black).clickable(indication = null, interactionSource = remember { androidx.compose.foundation.interaction.MutableInteractionSource() }) { ui = !ui }) {
        ss.Surface(Modifier.fillMaxSize())
        if (phase == ScreeningPhase.Preparing || (phase as? ScreeningPhase.Active)?.buffering == true) Spinner(Modifier.align(Alignment.Center))
        if (ui && phase is ScreeningPhase.Active) {
            Box(Modifier.fillMaxSize().background(Brush.verticalGradient(0f to Color(0xB3000000), .3f to Color.Transparent, .54f to Color.Transparent, 1f to Color(0xE6000000))))
            Row(Modifier.align(Alignment.TopStart).fillMaxWidth().padding(horizontal = 20.dp).padding(top = 14.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                BackKey(size = 48, onBack = leave)
                Column(Modifier.weight(1f)) {
                    CosText(ss.title?.takeIf { it != name }?.let { "$name · $it" } ?: (name + (episode?.let { " · S${it.first} E${it.second}" } ?: "")), CosType.body(16, Cos.Text, FontWeight.SemiBold), maxLines = 1)
                    Row(Modifier.padding(top = 2.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) { Box(Modifier.size(6.dp).background(if (ss.offline) Cos.Attn else Cos.Ok, CircleShape)); CosText(ss.sourceLabel + (t?.quality.orEmpty().takeIf { it.isNotBlank() }?.let { " · $it" } ?: ""), CosType.mono.copy(fontSize = 10.sp)) }
                }
                ss.badge?.let { b -> Box(Modifier.border(1.dp, Cos.Line, RoundedCornerShape(2.dp)).padding(6.dp, 4.dp)) { CosText(b, CosType.label.copy(fontSize = 9.sp, letterSpacing = .9.sp)) } }
            }
            Row(Modifier.align(Alignment.Center), horizontalArrangement = Arrangement.spacedBy(28.dp), verticalAlignment = Alignment.CenterVertically) {
                SeekKey("−10", "Back 10 seconds") { ss.seekBy(-10_000) }
                Box(Modifier.size(88.dp, 72.dp).background(Cos.Accent, RoundedCornerShape(2.dp)).semantics { contentDescription = if (playing) "Pause" else "Play" }.clickable(role = Role.Button) { ss.playPause() }, contentAlignment = Alignment.Center) { Glyph(if (playing) Icons.Filled.Pause else Icons.Filled.PlayArrow, 30.dp, Cos.OnAccent) }
                SeekKey("+10", "Forward 10 seconds") { ss.seekBy(10_000) }
            }
            Column(Modifier.align(Alignment.BottomStart).fillMaxWidth().navigationBarsPadding().padding(horizontal = 20.dp).padding(bottom = 14.dp)) {
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                    CosText(clockMs(pos), CosType.body(12, Cos.Text, FontWeight.Medium))
                    Box(Modifier.weight(1f).height(36.dp).pointerInput(total) { detectTapGestures { o -> if (total > 0) ss.seekTo((o.x / size.width * total).toLong()) } }, contentAlignment = Alignment.CenterStart) { Thread(frac, ThreadState.Saved, Modifier.fillMaxWidth(), large = true, showWords = false) }
                    CosText("−" + clockMs((total - pos).coerceAtLeast(0)), CosType.body(12, Cos.Muted, FontWeight.Medium))
                }
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp, Alignment.End)) {
                    buildList {
                        if (ss.audio.size > 1) add(Triple(Icons.Outlined.GraphicEq, "Audio", "audio"))
                        if (ss.subtitles.isNotEmpty()) add(Triple(Icons.Outlined.Subtitles, "Subtitles", "subs"))
                        if (ss.qualities.isNotEmpty()) add(Triple(Icons.Outlined.Tune, "Quality", "quality"))
                        if (LocalConnect.current != null && !ss.offline) add(Triple(Icons.Outlined.Cast, "Play on TV", "source"))
                    }.forEach { (ic, l, k) ->
                        Row(Modifier.height(48.dp).background(Color(0x99050506), RoundedCornerShape(2.dp)).border(1.dp, Cos.Line, RoundedCornerShape(2.dp)).clickable(role = Role.Button) { sheet = k }.padding(horizontal = 14.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) { Glyph(ic, 18.dp); CosText(l, CosType.body(13, Cos.Text, FontWeight.SemiBold)) }
                    }
                }
            }
        }
        when (phase) {
            is ScreeningPhase.SwitchOffer -> Panel(Modifier.align(Alignment.Center), "PLAYBACK STOPPED", phase.message, phase.resumeLabel) {
                Key("Stop", leave, Modifier.weight(1f), height = 48.dp, textSize = 13)
                phase.options.take(2).forEachIndexed { i, o -> Key(o, { ss.switchTo(i) }, Modifier.weight(2f), if (i == 0) KeyVariant.Primary else KeyVariant.Default, 48.dp, textSize = 13) }
            }
            is ScreeningPhase.Failed -> Panel(Modifier.align(Alignment.Center), "CAN’T PLAY THIS", phase.message, null) {
                if (phase.canRetry) Key("Try again", { ss.retry() }, Modifier.weight(1f), KeyVariant.Primary, 48.dp, textSize = 13)
                Key("Go back", leave, Modifier.weight(1f), height = 48.dp, textSize = 13)
            }
            ScreeningPhase.Ended -> Panel(Modifier.align(Alignment.Center), "FINISHED", name, null) {
                ss.nextPlayId?.let { n -> Key("Play the next episode", { nav.replace(PhoneRoute.Player(r.id, play = n)) }, Modifier.weight(2f), KeyVariant.Primary, 48.dp, textSize = 13) }
                Key("Back to details", leave, Modifier.weight(1f), height = 48.dp, textSize = 13)
            }
            else -> {}
        }
        ss.conflictAtMs?.let { at -> Panel(Modifier.align(Alignment.Center), "WATCHED ON ANOTHER DEVICE", "This title is now at ${clockMs(at)} on another device.", "Which place do you want to keep?") {
            Key("Keep my place", { ss.keepMine() }, Modifier.weight(1f), height = 48.dp, textSize = 13)
            Key("Jump to ${clockMs(at)}", { ss.adoptOther() }, Modifier.weight(1f), KeyVariant.Primary, 48.dp, textSize = 13)
        } }
        sheet?.let { k -> SideMenu(k, ss, onClose = { sheet = null }, onConnect = { scope.launch { runCatching { ss.finish() }; nav.replace(PhoneRoute.Detail(r.id, sheet = "connect")) } }) }
    }
}

@Composable
private fun Panel(modifier: Modifier, kick: String, head: String, body: String?, keys: @Composable RowScope.() -> Unit) =
    Column(modifier.widthIn(max = 460.dp).fillMaxWidth(.8f).background(Cos.Panel, RoundedCornerShape(3.dp)).border(1.dp, Cos.AttnLine, RoundedCornerShape(3.dp)).padding(18.dp)) {
        CosText(kick, CosType.label.copy(color = Cos.Attn, fontSize = 10.sp, letterSpacing = 1.2.sp))
        CosText(head, CosType.body(17, Cos.Text, FontWeight.Medium), Modifier.padding(top = 8.dp))
        body?.let { CosText(it, CosType.body(13, Cos.Muted), Modifier.padding(top = 6.dp)) }
        Row(Modifier.padding(top = 14.dp), horizontalArrangement = Arrangement.spacedBy(8.dp), content = keys)
    }

@Composable internal fun Spinner(modifier: Modifier) = Box(modifier.size(56.dp).border(2.dp, Cos.Line, CircleShape), contentAlignment = Alignment.Center) { Box(Modifier.size(10.dp).background(Cos.Accent, CircleShape)) }

/** An honest "not here" state: a heading and why. */
@Composable
fun Unavailable(head: String, body: String, modifier: Modifier = Modifier, action: Pair<String, () -> Unit>? = null) = Column(modifier.widthIn(max = 560.dp)) {
    CosText(head, CosType.title(26)); CosText(body, CosType.body(14, Cos.Muted).copy(lineHeight = 20.sp), Modifier.padding(top = 8.dp))
    action?.let { (l, go) -> Key(l, go, Modifier.padding(top = 16.dp), height = 48.dp, textSize = 14) }
}

@Composable private fun SeekKey(label: String, desc: String, onClick: () -> Unit) =
    Box(Modifier.size(64.dp).background(Color(0x99050506), RoundedCornerShape(2.dp)).border(1.dp, Cos.Line, RoundedCornerShape(2.dp)).semantics { contentDescription = desc }.clickable(role = Role.Button, onClick = onClick), contentAlignment = Alignment.Center) { CosText(label, CosType.mono.copy(fontSize = 14.sp, color = Cos.Text, fontWeight = FontWeight.Medium)) }

@Composable
private fun SideMenu(kind: String, ss: ScreeningSession, onClose: () -> Unit, onConnect: () -> Unit) {
    val (title, rows) = when (kind) {
        "audio" -> "Audio" to ss.audio
        "subs" -> "Subtitles" to (listOf(TrackChoice("", "Off", ss.subtitles.none { it.selected })) + ss.subtitles)
        "quality" -> "Quality" to ss.qualities
        else -> "Play on TV" to emptyList()
    }
    Box(Modifier.fillMaxSize().background(Color(0x66000000)).clickable(indication = null, interactionSource = remember { androidx.compose.foundation.interaction.MutableInteractionSource() }, onClick = onClose)) {
        Column(Modifier.align(Alignment.CenterEnd).fillMaxHeight().width(340.dp).background(Cos.Panel).border(1.dp, Cos.Line).clickable(indication = null, interactionSource = remember { androidx.compose.foundation.interaction.MutableInteractionSource() }) {}.verticalScroll(rememberScrollState()).padding(20.dp)) {
            Label(title); Spacer(Modifier.height(10.dp))
            rows.forEach { r -> Row(Modifier.fillMaxWidth().heightIn(min = 52.dp).clickable(enabled = r.available, role = Role.RadioButton) {
                when (kind) { "audio" -> ss.selectAudio(r.id); "subs" -> ss.selectSubtitle(r.id.ifEmpty { null }); "quality" -> ss.selectQuality(r.id) }; onClose() }, verticalAlignment = Alignment.CenterVertically) {
                Column(Modifier.weight(1f)) { CosText(r.label, CosType.body(15, if (r.selected) Cos.Text else if (r.available) Cos.Muted else Cos.Dim, if (r.selected) FontWeight.SemiBold else FontWeight.Normal)); r.note?.let { CosText(it, CosType.body(11, Cos.Muted)) } }
                if (r.selected) Glyph(Icons.Outlined.Check, 18.dp, Cos.Accent) }; HRule() }
            if (kind == "source") {
                CosText("Send this to one of your televisions. Your place goes with it.", CosType.body(13, Cos.Muted))
                Key("Choose a television…", onConnect, Modifier.fillMaxWidth().padding(top = 16.dp), height = 48.dp, icon = { Glyph(Icons.Outlined.Cast, 18.dp) }, textSize = 13)
            }
        }
    }
}

/** Helix Connect remote: this phone controls a television, over [LocalConnect]. */
@Composable
fun RemoteScreen(r: PhoneRoute.Remote, wide: Boolean) {
    val s = LocalSource.current; val nav = LocalNav.current
    val t = s.title(r.id) ?: return
    val connect = LocalConnect.current
    if (connect == null) {
        Column(Modifier.fillMaxSize().background(Cos.Bg).padding(top = LocalTopInset.current + 8.dp).padding(horizontal = 20.dp)) { BackKey(); Unavailable("Helix Connect isn’t available here", "This build can’t send playback to a television.", Modifier.padding(top = 40.dp)) }
        return
    }
    connect.Drive()
    val scope = rememberCoroutineScope()
    val link = connect.link
    val name = when (link) { is ConnectLink.Pending -> link.receiver; is ConnectLink.Active -> link.receiver; is ConnectLink.Lost -> link.receiver; else -> "" }
    val kc = when (link) { is ConnectLink.Lost, is ConnectLink.Ended -> Cos.Attn; else -> Cos.Accent }
    val playHere: () -> Unit = { scope.launch { val at = connect.returnHere(); s.refreshProgress(t.id); nav.replace(PhoneRoute.Player(t.id, play = r.play, startSeconds = at)) } }
    Box(Modifier.fillMaxSize().background(tint(t.hue))) {
        Stage(t, Modifier.fillMaxSize(), dim = .35f, cardTop = LocalTopInset.current + 56.dp, cardWidthFraction = 1f)
        Box(Modifier.fillMaxSize().background(Brush.verticalGradient(0f to Cos.Bg.copy(alpha = .6f), .7f to Cos.Bg)))
        Column(Modifier.fillMaxSize().padding(top = LocalTopInset.current).padding(24.dp).widthIn(max = 560.dp).align(Alignment.Center)) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) { Glyph(Icons.Outlined.Cast, 16.dp, kc); CosText(when (link) { is ConnectLink.Pending -> "WAITING FOR ${name.uppercase()}"; is ConnectLink.Active -> "PLAYING ON ${name.uppercase()}"; is ConnectLink.Lost -> "CONNECTION LOST"; is ConnectLink.Ended -> "NOT PLAYING ON A TELEVISION"; ConnectLink.Idle -> "HELIX CONNECT" } + (connect.badge?.let { " · $it" } ?: ""), CosType.label.copy(color = kc, fontSize = 10.sp, letterSpacing = 1.2.sp)) }
            Spacer(Modifier.weight(1f))
            CosText(t.title, CosType.display(44))
            CosText(when (link) { is ConnectLink.Pending -> "The television shows a confirmation. Nothing starts until someone accepts it there."; is ConnectLink.Active -> "The television plays with its own sign-in. Use this phone to control it."; is ConnectLink.Lost -> "This phone can’t reach the television. It may have gone to sleep or left the network. Your place is kept."; is ConnectLink.Ended -> link.message; ConnectLink.Idle -> "Nothing is being sent." }, CosType.body(14, Cos.Muted), Modifier.padding(top = 10.dp))
            if (link is ConnectLink.Active) {
                val total = link.durationMs.coerceAtLeast(1)
                Thread(link.positionMs.toFloat() / total, ThreadState.Saved, Modifier.padding(top = 28.dp), large = true, showWords = false)
                Row(Modifier.fillMaxWidth().padding(top = 10.dp)) { CosText(clockMs(link.positionMs), CosType.body(12, Cos.Text, FontWeight.Medium), Modifier.weight(1f)); if (link.durationMs > 0) CosText("−" + clockMs(link.durationMs - link.positionMs), CosType.body(12, Cos.Muted, FontWeight.Medium)) }
                Row(Modifier.fillMaxWidth().padding(top = 22.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    Key("−10", { connect.seekBy(-10_000) }, Modifier.weight(1f), height = 72.dp, textSize = 16)
                    Box(Modifier.weight(1.4f).height(72.dp).background(Cos.Accent, RoundedCornerShape(2.dp)).semantics { contentDescription = "Play or pause" }.clickable(role = Role.Button) { connect.playPause() }, contentAlignment = Alignment.Center) { Glyph(if (link.playing) Icons.Filled.Pause else Icons.Filled.PlayArrow, 28.dp, Cos.OnAccent) }
                    Key("+10", { connect.seekBy(10_000) }, Modifier.weight(1f), height = 72.dp, textSize = 16)
                }
            }
            Column(Modifier.padding(top = 22.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Key(if (link is ConnectLink.Lost) "Play on this phone instead" else "Continue on this phone", playHere, Modifier.fillMaxWidth(), height = 54.dp, textSize = 15)
                if (link is ConnectLink.Active) connect.lossControl?.let { lc -> Box(Modifier.fillMaxWidth().height(44.dp).border(1.dp, Cos.Line, RoundedCornerShape(2.dp)).clickable { connect.simulateLoss() }, contentAlignment = Alignment.Center) { CosText(lc, CosType.mono.copy(letterSpacing = .7.sp, fontSize = 11.sp)) } }
                if (link is ConnectLink.Lost) Key("Keep waiting", { connect.keepWaiting() }, Modifier.fillMaxWidth(), KeyVariant.Text, 48.dp)
                if (link is ConnectLink.Pending) Key("Cancel", { connect.cancel(); nav.back() }, Modifier.fillMaxWidth(), KeyVariant.Text, 44.dp)
                Key("Back", { nav.back() }, Modifier.fillMaxWidth(), KeyVariant.Text, 44.dp)
            }
        }
    }
}
