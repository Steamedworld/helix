package app.helix.cinema.phone

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Pause
import androidx.compose.material.icons.filled.PlayArrow
import androidx.compose.material.icons.outlined.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.helix.cinema.*

@Composable
internal fun SmallKey(icon: androidx.compose.ui.graphics.vector.ImageVector, desc: String, onClick: () -> Unit) =
    Box(Modifier.size(44.dp).background(Cos.Fill, RoundedCornerShape(2.dp)).border(1.dp, Cos.Line, RoundedCornerShape(2.dp)).semantics { contentDescription = desc }.clickable(role = Role.Button, onClick = onClick), contentAlignment = Alignment.Center) { Glyph(icon, 18.dp) }

@Composable
private fun Toggle(on: Boolean) = Box(Modifier.size(52.dp, 28.dp).background(if (on) Cos.Accent else Cos.Fill, RoundedCornerShape(2.dp)).border(1.dp, if (on) Cos.Accent else Cos.Line, RoundedCornerShape(2.dp))) {
    Box(Modifier.offset(x = if (on) 27.dp else 3.dp, y = 3.dp).size(20.dp).background(if (on) Cos.OnAccent else Cos.Muted, RoundedCornerShape(1.dp)))
}

@Composable
private fun Segmented(options: List<String>, sel: Int, onSel: (Int) -> Unit) = Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
    options.forEachIndexed { i, l -> val on = i == sel
        Box(Modifier.weight(1f).height(44.dp).background(if (on) Cos.Accent else Cos.Fill, RoundedCornerShape(2.dp)).border(1.dp, if (on) Cos.Accent else Cos.Line, RoundedCornerShape(2.dp)).clickable(role = Role.RadioButton) { onSel(i) }, contentAlignment = Alignment.Center) { CosText(l, CosType.body(13, if (on) Cos.OnAccent else Cos.Text, FontWeight.SemiBold)) } }
}

@Composable
fun DownloadsScreen(conflict: Boolean, wide: Boolean, scenario: String? = null) {
    val s = LocalSource.current; val nav = LocalNav.current
    if (scenario != null && scenario != "conflict") { DownloadsScenario(scenario, wide); return }
    val leases = s.leases().filter { it.deviceId == "pixel" || (conflict && it.deviceId == "tab") }
    val busy = leases.filter { it.state != LeaseState.Done && it.state != LeaseState.Failed }
    val ready = leases.filter { it.state == LeaseState.Done }
    var wifi by remember { mutableStateOf(true) }; var limit by remember { mutableIntStateOf(1) }; var subs by remember { mutableIntStateOf(0) }
    var kept by remember { mutableStateOf<String?>(null) }
    Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(top = LocalTopInset.current + 14.dp).padding(horizontal = 20.dp).padding(bottom = 28.dp)) {
        ScreenTitle("Downloads")
        CosText("USING 43 GB OF 64 GB ON THIS PHONE · PRIVATE TO INES", CosType.body(11, Cos.Muted, FontWeight.Medium).copy(letterSpacing = .6.sp), Modifier.padding(top = 6.dp))
        Box(Modifier.fillMaxWidth().padding(top = 10.dp).height(4.dp).background(Color(0x1AFFFFFF))) { Box(Modifier.fillMaxHeight().fillMaxWidth(43f / 64f).background(Cos.Accent)) }
        if (!nav.online) Row(Modifier.fillMaxWidth().padding(top = 14.dp).border(1.dp, Cos.AttnLine, RoundedCornerShape(3.dp)).padding(12.dp, 12.dp), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            Box(Modifier.padding(top = 6.dp).size(6.dp).background(Cos.Attn, CircleShape)); CosText("Your Home can’t be reached. Everything below still plays. What you watch is kept here and sent when you reconnect.", CosType.body(13))
        }
        if (conflict && kept == null) Column(Modifier.fillMaxWidth().padding(top = 14.dp).background(Cos.Panel, RoundedCornerShape(3.dp)).border(1.dp, Cos.Line, RoundedCornerShape(3.dp)).padding(14.dp)) {
            CosText("TWO PLACES · MERIDIAN S1 E2", CosType.label.copy(color = Cos.Attn, letterSpacing = 1.2.sp, fontSize = 10.sp))
            CosText("Offline you reached 31:05. Your Home has 12:40. Which should be kept?", CosType.body(17, Cos.Text, FontWeight.Medium), Modifier.padding(top = 8.dp))
            Thread(.26f, ThreadState.TwoPlaces, Modifier.padding(top = 16.dp, bottom = 6.dp), secondFraction = .65f, showWords = false)
            Row(Modifier.padding(top = 14.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Key("Keep the Home’s", { kept = "home" }, Modifier.weight(1f), height = 48.dp, textSize = 13); Key("Use the phone’s", { kept = "phone" }, Modifier.weight(1f), KeyVariant.Primary, 48.dp, textSize = 13)
            }
        }
        if (busy.isNotEmpty()) { Label("In progress", Modifier.padding(top = 24.dp, bottom = 2.dp)); busy.forEach { l -> BusyRow(l) } }
        Label("Available offline", Modifier.padding(top = 24.dp, bottom = 2.dp))
        if (ready.isEmpty()) CosText("Nothing downloaded yet. Open a title and choose Download.", CosType.body(14, Cos.Muted), Modifier.padding(vertical = 14.dp))
        ready.forEach { l -> s.title(l.titleId)?.let { t ->
            val resolved = kept != null && l.thread == LeaseThread.Conflict
            val thread = when { resolved -> LeaseThread.Pending; else -> l.thread }
            Row(Modifier.fillMaxWidth().padding(vertical = 12.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                Box(Modifier.width(104.dp).aspectRatio(16f / 9f).clip(RoundedCornerShape(2.dp)).background(tint(t.hue)).clickable { nav.push(PhoneRoute.Player(t.id)) }, contentAlignment = Alignment.Center) {
                    ArtImage(t.art.thumb, Modifier.fillMaxSize(), decodeWidth = 320); Glyph(Icons.Filled.PlayArrow, 22.dp)
                }
                Column(Modifier.weight(1f).clickable { nav.push(PhoneRoute.Detail(t.id)) }) {
                    CosText(t.title + (l.episodeLabel?.let { " · " + it.substringBefore(" ·") } ?: ""), CosType.body(15, Cos.Text, FontWeight.SemiBold), maxLines = 1)
                    Thread(l.pct / 100f, when (thread) { LeaseThread.Conflict -> ThreadState.TwoPlaces; LeaseThread.Pending -> ThreadState.Waiting; LeaseThread.Offline -> ThreadState.OnDevice; else -> ThreadState.Saved }, Modifier.padding(top = 9.dp, bottom = 7.dp), secondFraction = l.pct2?.let { it / 100f }, showWords = false)
                    val (cap, col) = when {
                        resolved -> "KEPT ${kept!!.uppercase()}’S · WAITING TO SYNC" to Cos.Muted
                        l.expiring -> "RENEW WITHIN 2 DAYS · BALANCED · ${l.size}" to Cos.Attn
                        thread == LeaseThread.Conflict -> "TWO PLACES · CHOOSE ABOVE · HIGH · ${l.size}" to Cos.Attn
                        thread == LeaseThread.Pending -> "RESUME FROM 0:17:41 · STORAGE SAVER · 400 MB" to Cos.Muted
                        else -> "RESUME FROM 1:19:22 · ORIGINAL · ${l.size}" to Cos.Muted
                    }
                    CosText(cap, CosType.body(11, col, FontWeight.Medium).copy(letterSpacing = .4.sp))
                }
                SmallKey(Icons.Outlined.DeleteOutline, "Remove download of ${t.title}") {}
            }
            HRule()
        } }
        Label("Download settings", Modifier.padding(top = 26.dp, bottom = 2.dp))
        listOf("Only on Wi-Fi" to wifi, "Keep what I’ve finished" to false).forEachIndexed { i, (l, on) ->
            Row(Modifier.fillMaxWidth().heightIn(min = 52.dp).clickable(role = Role.Switch) { if (i == 0) wifi = !wifi }, verticalAlignment = Alignment.CenterVertically) { CosText(l, CosType.body(15, Cos.Text, FontWeight.Medium), Modifier.weight(1f)); Toggle(if (i == 0) wifi else on) }; HRule()
        }
        CosText("Storage limit", CosType.body(13, Cos.Muted), Modifier.padding(top = 14.dp, bottom = 8.dp)); Segmented(listOf("16 GB", "32 GB", "64 GB", "No limit"), limit) { limit = it }
        CosText("Subtitles on downloads", CosType.body(13, Cos.Muted), Modifier.padding(top = 14.dp, bottom = 8.dp)); Segmented(listOf("Off", "Original", "All"), subs) { subs = it }
        CosText("Downloads are encrypted on this phone and private to you; another member signed in here can’t see or open them. This protects them at rest. It is not copy protection. Your Home can end a download’s permission, and this phone finds out the next time it connects.", CosType.body(12, Cos.Muted).copy(lineHeight = 19.sp), Modifier.padding(top = 18.dp))
    }
}

@Composable
private fun BusyRow(l: Lease) {
    val s = LocalSource.current; val nav = LocalNav.current
    val t = s.title(l.titleId) ?: return
    var paused by remember { mutableStateOf(l.state == LeaseState.Paused) }
    Column(Modifier.fillMaxWidth().padding(vertical = 12.dp)) {
        Row(Modifier.clickable { nav.push(PhoneRoute.Detail(t.id)) }, verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            Box(Modifier.width(88.dp).aspectRatio(16f / 9f).clip(RoundedCornerShape(2.dp)).background(tint(t.hue))) { ArtImage(t.art.thumb, Modifier.fillMaxSize(), decodeWidth = 320) }
            Column(Modifier.weight(1f)) {
                CosText(t.title, CosType.body(15, Cos.Text, FontWeight.SemiBold), maxLines = 1)
                CosText((if (paused) "PAUSED" else "WAITING FOR YOUR HOME") + " · HIGH · ${l.size}", CosType.body(11, if (paused) Cos.Muted else Cos.Attn, FontWeight.Medium), Modifier.padding(top = 3.dp))
            }
            SmallKey(if (paused) Icons.Filled.PlayArrow else Icons.Filled.Pause, if (paused) "Resume" else "Pause") { paused = !paused }
        }
        Box(Modifier.fillMaxWidth().padding(top = 12.dp).height(4.dp).background(Color(0x1AFFFFFF))) { Box(Modifier.fillMaxHeight().fillMaxWidth((l.downloadPct ?: 0) / 100f).background(Cos.Accent)) }
    }
    HRule()
}

@Composable
fun YouScreen(wide: Boolean) {
    val s = LocalSource.current; val nav = LocalNav.current
    var sheet by remember { mutableStateOf(false) }
    val panel = wide && androidx.compose.ui.platform.LocalConfiguration.current.screenWidthDp >= 840
    val me = s.members().first { it.me }
    val rows = listOf(
        Triple(Icons.Outlined.BookmarkBorder, "Watchlist" to "${s.watchlist().size} titles", { nav.top(PhoneRoute.Library("watchlist")) }),
        Triple(Icons.Outlined.History, "History" to "Everything you’ve started", { nav.top(PhoneRoute.Library("history")) }),
        Triple(Icons.Outlined.FileDownload, "Downloads" to "${s.leases().count { it.deviceId == "pixel" && it.state == LeaseState.Done }} on this phone", { nav.top(PhoneRoute.Downloads()) }),
        Triple(Icons.Outlined.Cast, "Helix Connect" to "1 television ready", { nav.push(PhoneRoute.Devices) }),
        Triple(Icons.Outlined.Home, "Trusted Homes" to "${s.homes().count { it.id != "home" }} connected", { nav.push(PhoneRoute.TrustedHomes) }),
        Triple(Icons.Outlined.Tune, "Settings" to "Playback, appearance, this phone", { nav.push(PhoneRoute.Settings) }),
        Triple(Icons.Outlined.Group, "Switch member" to "", { nav.top(PhoneRoute.Members) }),
        Triple(Icons.Outlined.Logout, "Sign out" to "Removes your downloads from this phone", { }),
    )
    Box(Modifier.fillMaxSize()) {
        Row(Modifier.fillMaxSize()) {
        Column((if (panel) Modifier.weight(1f).fillMaxHeight() else Modifier.fillMaxSize()).verticalScroll(rememberScrollState()).padding(top = LocalTopInset.current + 14.dp).padding(horizontal = 20.dp).padding(bottom = 28.dp).widthIn(max = 640.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(14.dp)) {
                Box(Modifier.size(60.dp).background(tint(215f, .3f), RoundedCornerShape(2.dp)), contentAlignment = Alignment.Center) { CosText(me.name.take(1), CosType.body(24, Cos.Text, FontWeight.SemiBold)) }
                Column { CosText(me.name, CosType.title(30)); CosText("ALDER ROW · ${me.role.uppercase()}", CosType.body(11, Cos.Muted, FontWeight.Medium), Modifier.padding(top = 2.dp)) }
            }
            Box(Modifier.padding(top = 18.dp).fillMaxWidth().height(1.dp).background(Cos.Line))
            rows.forEach { (ic, ld, go) ->
                Row(Modifier.fillMaxWidth().heightIn(min = 58.dp).clickable(role = Role.Button, onClick = go), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(14.dp)) {
                    Glyph(ic, 20.dp, Cos.Muted)
                    Column(Modifier.weight(1f)) { CosText(ld.first, CosType.body(15, Cos.Text, FontWeight.SemiBold)); if (ld.second.isNotEmpty()) CosText(ld.second, CosType.body(12, Cos.Muted)) }
                    Glyph(Icons.Outlined.ChevronRight, 20.dp, Cos.Dim)
                }
                HRule()
            }
        }
        if (panel) TabletConnectSettings(Modifier.weight(1f).fillMaxHeight())
        }
        if (sheet) BottomSheet({ sheet = false }) {
            Label("Helix Connect", Modifier.padding(top = 14.dp)); CosText("Your televisions", CosType.title(24), Modifier.padding(top = 6.dp, bottom = 8.dp))
            s.devices().filter { it.receiver != null }.forEach { d -> Row(Modifier.fillMaxWidth().heightIn(min = 56.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                Glyph(Icons.Outlined.Tv, 22.dp); Column(Modifier.weight(1f)) { CosText(d.name, CosType.body(15, Cos.Text, FontWeight.SemiBold)); CosText(when (d.receiver) { "ready" -> "Ready"; "off" -> "Receiver switched off"; else -> "Can’t be reached" }, CosType.body(12, if (d.receiver == "ready") Cos.Ok else Cos.Muted)) } }; HRule() }
            CosText("Pick a title, then choose Play on TV.", CosType.body(12, Cos.Muted), Modifier.padding(top = 12.dp))
        }
    }
}

@Composable
fun SettingsScreen(wide: Boolean) {
    val nav = LocalNav.current
    var auto by remember { mutableStateOf(true) }
    Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(top = LocalTopInset.current + 8.dp).padding(horizontal = 20.dp).padding(bottom = 28.dp).widthIn(max = 640.dp)) {
        BackKey(Modifier.offset(x = (-8).dp), 44)
        ScreenTitle("Settings", Modifier.padding(top = 4.dp))
        Box(Modifier.padding(top = 14.dp).fillMaxWidth().height(1.dp).background(Cos.Line))
        data class Row3(val l: String, val d: String, val v: String? = null, val vc: Color = Cos.Muted, val tog: Boolean = false)
        listOf(Row3("Play the next episode automatically", "Pauses after three in a row.", tog = true), Row3("Audio language", "The last track you chose is remembered.", "ORIGINAL"),
            Row3("This phone", "Signed in as Ines · Alder Row", if (nav.online) "CONNECTED" else "OFFLINE", if (nav.online) Cos.Ok else Cos.Attn), Row3("Storage", "Downloads are encrypted and private to you.", "43 GB"),
            Row3("Disconnect from this Home", "Signs out and removes downloads.")).forEach { r ->
            Row(Modifier.fillMaxWidth().heightIn(min = 60.dp).clickable { if (r.tog) auto = !auto }.padding(vertical = 8.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                Column(Modifier.weight(1f)) { CosText(r.l, CosType.body(15, Cos.Text, FontWeight.SemiBold)); CosText(r.d, CosType.body(12, Cos.Muted).copy(lineHeight = 17.sp)) }
                if (r.tog) Toggle(auto); r.v?.let { CosText(it, CosType.body(11, r.vc, FontWeight.Medium)) }
            }
            HRule()
        }
        CosText("Font licences: Hanken Grotesk and Geist Mono, SIL Open Font License 1.1.", CosType.body(11, Cos.Dim), Modifier.padding(top = 20.dp))
    }
}

/** Tablet-only: Helix Connect and the settings that matter here sit beside the You list (prototype: Tablet, Connect). */
@Composable
fun TabletConnectSettings(modifier: Modifier) {
    val s = LocalSource.current; val nav = LocalNav.current
    var next by remember { mutableStateOf(true) }; var atmos by remember { mutableStateOf(true) }
    Column(modifier.verticalScroll(rememberScrollState()).padding(top = LocalTopInset.current + 14.dp, end = 24.dp, bottom = 28.dp)) {
        Column(Modifier.fillMaxWidth().background(Cos.Panel).border(1.dp, Cos.Line).padding(18.dp)) {
            Label("Helix Connect")
            CosText("Send what you’re watching to one of your own televisions. This tablet becomes the remote.", CosType.body(13, Cos.Muted).copy(lineHeight = 19.sp), Modifier.padding(top = 6.dp))
            CosText("Nothing is playing elsewhere", CosType.title(22), Modifier.padding(top = 14.dp))
            s.devices().filter { it.receiver != null }.forEach { d ->
                val ok = d.receiver == "ready"
                Row(Modifier.fillMaxWidth().heightIn(min = 60.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                    Glyph(Icons.Outlined.Tv, 20.dp, Cos.Muted)
                    Column(Modifier.weight(1f)) {
                        CosText(d.name, CosType.body(14, Cos.Text, FontWeight.SemiBold))
                        CosText(when (d.receiver) { "ready" -> "Ready on this network"; "off" -> "Receiving is switched off on the television"; else -> "Not reachable" }, CosType.body(12, Cos.Muted))
                    }
                    Key(if (ok) "Play here" else "Unavailable", { nav.push(PhoneRoute.Devices) }, variant = if (ok) KeyVariant.Primary else KeyVariant.Default, height = 40.dp, enabled = ok)
                }
                HRule()
            }
            CosText("Playback is simulated in this build.", CosType.body(12, Cos.Muted), Modifier.padding(top = 10.dp))
        }
        Label("Settings", Modifier.padding(top = 24.dp, bottom = 8.dp)); HRule()
        listOf(Triple("Play the next episode automatically", "Pauses after three in a row.", next), Triple("Atmosphere", "Lets the selected title tint the screen, slightly.", atmos)).forEachIndexed { i, (l, d, on) ->
            Row(Modifier.fillMaxWidth().heightIn(min = 60.dp).clickable { if (i == 0) next = !next else atmos = !atmos }.padding(vertical = 8.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                Column(Modifier.weight(1f)) { CosText(l, CosType.body(15, Cos.Text, FontWeight.SemiBold)); CosText(d, CosType.body(12, Cos.Muted)) }
                Toggle(on)
            }
            HRule()
        }
    }
}

/** Review scenarios for the Downloads presentation. Demonstration rows only: nothing here talks to a download manager. */
private data class DlSpec(val titleId: String, val episode: String?, val caption: String, val color: Color, val fraction: Float?, val indeterminate: Boolean = false, val action: String? = null, val actionIcon: androidx.compose.ui.graphics.vector.ImageVector? = null)

@Composable
private fun DownloadsScenario(scenario: String, wide: Boolean) {
    val s = LocalSource.current; val nav = LocalNav.current
    val unreachable = scenario == "unreachable"
    val nine = "nine"
    val inProgress: List<DlSpec> = when (scenario) {
        "waiting" -> listOf(DlSpec(nine, null, "WAITING FOR YOUR HOME TO PREPARE · HIGH · 5.4 GB", Cos.Attn, 0f))
        "preparing" -> listOf(DlSpec(nine, null, "PREPARING ON YOUR HOME · HIGH · ABOUT 6 MIN", Cos.Accent, null, indeterminate = true))
        "downloading" -> listOf(DlSpec(nine, null, "DOWNLOADING · 2.3 OF 5.4 GB · 42%", Cos.Accent, .42f, action = "Pause", actionIcon = Icons.Filled.Pause))
        "paused" -> listOf(DlSpec(nine, null, "PAUSED · 42% · RESUMES ON WI-FI", Cos.Muted, .42f, action = "Resume", actionIcon = Icons.Filled.PlayArrow))
        "failed" -> listOf(DlSpec(nine, null, "FAILED · NOT ENOUGH SPACE ON THIS PHONE", Cos.Bad, .42f, action = "Try again", actionIcon = Icons.Outlined.Refresh))
        else -> emptyList()
    }
    val ready: List<DlSpec> = when (scenario) {
        "expiring" -> listOf(DlSpec("kite", null, "RENEW WITHIN 2 DAYS · BALANCED · 1.1 GB · REACH YOUR HOME TO RENEW", Cos.Attn, 1f), DlSpec("perihelion", null, "RESUME FROM 1:19:22 · ORIGINAL · 38 GB", Cos.Muted, .62f))
        "unreachable", "available" -> listOf(DlSpec("perihelion", null, "RESUME FROM 1:19:22 · ORIGINAL · 38 GB", Cos.Muted, .62f), DlSpec("harbour", "S1 E3", "RESUME FROM 0:17:41 · STORAGE SAVER · 400 MB", Cos.Muted, .34f))
        else -> emptyList()
    }
    Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(top = LocalTopInset.current + 14.dp).padding(horizontal = if (wide) 28.dp else 20.dp).padding(bottom = 28.dp).widthIn(max = 720.dp)) {
        ScreenTitle("Downloads")
        CosText("USING 43 GB OF 64 GB ON THIS PHONE · PRIVATE TO INES", CosType.body(11, Cos.Muted, FontWeight.Medium).copy(letterSpacing = .6.sp), Modifier.padding(top = 6.dp))
        Box(Modifier.fillMaxWidth().padding(top = 10.dp).height(4.dp).background(Color(0x1AFFFFFF))) { Box(Modifier.fillMaxHeight().fillMaxWidth(43f / 64f).background(Cos.Accent)) }
        if (unreachable) Column(Modifier.fillMaxWidth().padding(top = 16.dp).background(Cos.Attn.copy(alpha = .08f), RoundedCornerShape(3.dp)).border(1.dp, Cos.AttnLine, RoundedCornerShape(3.dp)).padding(16.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) { Box(Modifier.size(8.dp).background(Cos.Attn, CircleShape)); Label("Home unreachable · last reached 19:52", color = Cos.Attn) }
            CosText("Your Home can’t be reached", CosType.title(24), Modifier.padding(top = 8.dp))
            CosText("Everything below still plays. What you watch is kept here and sent when you reconnect. Downloads that finish preparing, and permission renewals, wait until then.", CosType.body(13, Cos.Muted).copy(lineHeight = 19.sp), Modifier.padding(top = 6.dp))
        }
        if (scenario == "expiring") Row(Modifier.fillMaxWidth().padding(top = 16.dp).border(1.dp, Cos.AttnLine, RoundedCornerShape(3.dp)).padding(12.dp), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            Box(Modifier.padding(top = 6.dp).size(6.dp).background(Cos.Attn, CircleShape)); CosText("One download’s permission ends in 2 days. Open Helix on the same network as your Home to renew it.", CosType.body(13))
        }
        if (inProgress.isNotEmpty()) { Label("In progress", Modifier.padding(top = 24.dp, bottom = 2.dp)); inProgress.forEach { DlScenarioRow(it, s, nav) } }
        Label("Available offline", Modifier.padding(top = 24.dp, bottom = 2.dp))
        if (ready.isEmpty()) CosText("Nothing finished yet. Downloads appear here when they are on this phone.", CosType.body(14, Cos.Muted), Modifier.padding(vertical = 14.dp))
        ready.forEach { DlScenarioRow(it, s, nav) }
        CosText("Demonstration states. Nothing here is downloading.", CosType.body(11, Cos.Dim), Modifier.padding(top = 24.dp))
    }
}

@Composable
private fun DlScenarioRow(d: DlSpec, s: CinemaSource, nav: PhoneNav) {
    val t = s.title(d.titleId) ?: return
    Column(Modifier.fillMaxWidth().padding(vertical = 12.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            Box(Modifier.width(104.dp).aspectRatio(16f / 9f).clip(RoundedCornerShape(2.dp)).background(tint(t.hue)).clickable { nav.push(PhoneRoute.Detail(t.id)) }) { ArtImage(t.art.thumb, Modifier.fillMaxSize(), decodeWidth = 320) }
            Column(Modifier.weight(1f)) {
                CosText(t.title + (d.episode?.let { " · $it" } ?: ""), CosType.body(15, Cos.Text, FontWeight.SemiBold), maxLines = 1)
                CosText(d.caption, CosType.body(11, d.color, FontWeight.Medium).copy(letterSpacing = .4.sp), Modifier.padding(top = 4.dp))
            }
            if (d.action != null && d.actionIcon != null) SmallKey(d.actionIcon, d.action) {}
        }
        Box(Modifier.fillMaxWidth().padding(top = 12.dp).height(4.dp).background(Color(0x1AFFFFFF))) {
            if (d.indeterminate) Box(Modifier.fillMaxHeight().fillMaxWidth(.3f).offset(x = 90.dp).background(Cos.Accent.copy(alpha = .8f)))
            else Box(Modifier.fillMaxHeight().fillMaxWidth(d.fraction ?: 0f).background(if (d.color == Cos.Bad) Cos.Bad else Cos.Accent))
        }
    }
    HRule()
}
