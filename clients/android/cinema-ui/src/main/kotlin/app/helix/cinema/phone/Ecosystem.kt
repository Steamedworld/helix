package app.helix.cinema.phone

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Pause
import androidx.compose.material.icons.filled.PlayArrow
import androidx.compose.material.icons.outlined.Cast
import androidx.compose.material.icons.outlined.Tv
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.helix.cinema.*
import kotlinx.coroutines.launch

@Composable
private fun Dot(c: Color, hollow: Boolean = false) =
    Box(Modifier.size(8.dp).let { if (hollow) it.border(1.dp, Cos.Dim, CircleShape) else it.background(c, CircleShape) })

/** Helix Connect: move playback to your own televisions, over [LocalConnect]. Review builds label it as simulated. */
@Composable
fun ConnectScreen(wide: Boolean) {
    val connect = LocalConnect.current
    val scope = rememberCoroutineScope()
    Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(top = LocalTopInset.current + 8.dp).padding(horizontal = 20.dp).padding(bottom = 28.dp).widthIn(max = 640.dp)) {
        BackKey(Modifier.offset(x = (-8).dp), 44)
        Label("Move playback between your own devices", Modifier.padding(top = 6.dp))
        ScreenTitle("Helix Connect", Modifier.padding(top = 4.dp))
        if (connect == null) { Unavailable("Not available here", "This build can’t send playback to a television.", Modifier.padding(top = 20.dp)); return@Column }
        connect.Drive()
        val link = connect.link
        val (kick, head, body) = when (link) {
            ConnectLink.Idle -> Triple("READY", "Nothing is being sent", "Open a title and choose Play on TV. Your place goes with it.")
            is ConnectLink.Pending -> Triple("WAITING FOR THE TELEVISION", "Asking ${link.receiver}…", "The television shows a confirmation on screen. Nothing starts until someone accepts it there.")
            is ConnectLink.Active -> Triple("PLAYING ON ${link.receiver.uppercase()}", "Controlling ${link.receiver}", "The television plays with its own sign-in. This device only sends controls.")
            is ConnectLink.Lost -> Triple("CONNECTION LOST", "Lost contact with the television", "It may keep playing. Your place is kept.")
            is ConnectLink.Ended -> Triple("NOT PLAYING", link.message, "Open a title and choose Play on TV to try again.")
        }
        val lost = link is ConnectLink.Lost || link is ConnectLink.Ended
        Column(Modifier.padding(top = 18.dp).fillMaxWidth().background(Cos.Panel).border(1.dp, if (lost) Cos.Attn.copy(alpha = .4f) else Cos.Line).padding(18.dp)) {
            Label(kick + if (connect.simulated) " · SIMULATED" else "", color = when { lost -> Cos.Attn; link is ConnectLink.Active -> Cos.Accent; else -> Cos.Muted })
            CosText(head, CosType.title(26), Modifier.padding(top = 8.dp))
            CosText(body, CosType.body(14, Cos.Muted).copy(lineHeight = 20.sp), Modifier.padding(top = 6.dp))
            if (link is ConnectLink.Active) {
                Row(Modifier.padding(top = 16.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                    CosText(clockMs(link.positionMs), CosType.mono.copy(color = Cos.Text)); Box(Modifier.weight(1f)) { Thread(if (link.durationMs > 0) link.positionMs.toFloat() / link.durationMs else 0f, ThreadState.Saved, showWords = false) }; if (link.durationMs > 0) CosText("−" + clockMs(link.durationMs - link.positionMs), CosType.mono)
                }
            }
            Row(Modifier.padding(top = 16.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                if (link is ConnectLink.Active) {
                    Key("−10", { connect.seekBy(-10_000) }, Modifier.width(64.dp), height = 44.dp)
                    Key(if (link.playing) "Pause" else "Play", { connect.playPause() }, Modifier.width(88.dp), KeyVariant.Primary, 44.dp, icon = { Glyph(if (link.playing) Icons.Filled.Pause else Icons.Filled.PlayArrow, 18.dp, Cos.OnAccent) })
                    Key("+10", { connect.seekBy(10_000) }, Modifier.width(64.dp), height = 44.dp)
                }
                if (link is ConnectLink.Pending) Key("Cancel", { connect.cancel() }, height = 44.dp)
                if (link is ConnectLink.Active || link is ConnectLink.Lost) Key("Stop on the television", { scope.launch { connect.returnHere() } }, height = 44.dp)
                if (link is ConnectLink.Lost) Key("Keep waiting", { connect.keepWaiting() }, height = 44.dp)
            }
            if (link is ConnectLink.Active && connect.simulated) CosText("DEMO · LOSE CONNECTION", CosType.body(11, Cos.Muted, FontWeight.Medium), Modifier.padding(top = 12.dp).border(1.dp, Cos.Line).clickable { connect.simulateLoss() }.padding(horizontal = 10.dp, vertical = 8.dp))
        }
        Row(Modifier.padding(top = 26.dp, bottom = 8.dp), verticalAlignment = Alignment.CenterVertically) { Label("Your receivers", Modifier.weight(1f)); Key("Refresh", { connect.refresh() }, variant = KeyVariant.Text, height = 36.dp, textSize = 12) }
        HRule()
        connect.status?.let { CosText(it, CosType.body(13, Cos.Muted), Modifier.padding(vertical = 12.dp)) }
        connect.receivers.forEach { d ->
            Row(Modifier.fillMaxWidth().heightIn(min = 68.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(14.dp)) {
                Glyph(Icons.Outlined.Tv, 22.dp, Cos.Muted)
                Column(Modifier.weight(1f)) {
                    CosText(d.name, CosType.body(15, Cos.Text, FontWeight.SemiBold))
                    Row(Modifier.padding(top = 3.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) { Dot(if (d.ready) Cos.Ok else Cos.Attn); CosText(d.status, CosType.body(12, Cos.Muted)) }
                }
            }
            HRule()
        }
        CosText("Only televisions signed in as you appear here. A television must switch on “Play from my other devices” itself; nothing can turn that on remotely.", CosType.body(12, Cos.Muted).copy(lineHeight = 18.sp), Modifier.padding(top = 12.dp))
        Label("Other kinds of receiver", Modifier.padding(top = 26.dp, bottom = 8.dp)); HRule()
        connect.families.forEach { f ->
            Row(Modifier.fillMaxWidth().padding(vertical = 12.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(14.dp)) {
                Glyph(Icons.Outlined.Cast, 22.dp, Cos.Dim)
                Column(Modifier.weight(1f)) { CosText(f.name, CosType.body(15, Cos.Muted, FontWeight.SemiBold)); CosText(f.note, CosType.body(12, Cos.Muted).copy(lineHeight = 17.sp)) }
                Label(f.tag, color = Cos.Muted)
            }
            HRule()
        }
    }
}

/** Trusted Homes: read-only on the phone. Inviting, sharing and ending connections stay in Helix Control. */
@Composable
fun TrustedHomesScreen(wide: Boolean) {
    val s = LocalSource.current
    val homes = s.homes().filter { it.id != "home" }
    var sel by remember { mutableStateOf(homes.firstOrNull()?.id ?: "") }
    val h = homes.firstOrNull { it.id == sel } ?: homes.firstOrNull()
    val shared = homes.count { it.permission == Permission.Play || it.permission == Permission.View }
    @Composable fun detail(h: Home) {
        val legacy = h.status == "legacy"; val none = h.permission == Permission.None
        val kick = if (legacy) "OLDER CONNECTION · NEEDS MIGRATION" else if (none) "CONNECTED · NOT YET AUTHORISED" else "CONNECTED AND SHARING"
        val body = if (legacy) "This Home was paired the old way, with one token that opens everything. It can’t be limited to particular libraries. The owner can move it to an invitation in Helix Control, then retire the old token."
        else if (none) "The two Homes trust each other, and that is all. Until its owner shares a library, this Home can’t see a single title there, and it can’t see yours."
        else "Connected since ${h.since}. Its owner decides what this Home may see and play, and can change that at any time."
        val facts = listOf(
            "Playback" to (if (h.permission == Permission.Play) "Allowed for shared libraries" else if (h.permission == Permission.Legacy) "Allowed" else "Not allowed"),
            "Downloads" to "Never from another Home",
            "Progress exchange" to (if (h.sync == "Off") "Off" else "On, both Homes agreed"),
            "Who you appear as" to (if (h.identity == "Per member") "An anonymous code per member" else if (h.identity == "Home aggregate") "One anonymous code for the whole Home" else "—"),
            "Credential" to (if (legacy) "Home-wide token · can’t be renewed per Home" else "Active · renewed 12 Nov"),
        )
        Column(Modifier.fillMaxWidth().background(Cos.Panel).border(1.dp, Cos.Line).padding(18.dp)) {
            Label(kick)
            CosText(h.name, CosType.title(26), Modifier.padding(top = 8.dp))
            CosText(body, CosType.body(14, if (legacy) Cos.Attn else Cos.Muted).copy(lineHeight = 20.sp), Modifier.padding(top = 6.dp))
            Label("Shared with you", Modifier.padding(top = 20.dp, bottom = 6.dp)); HRule()
            if (h.libraries.isEmpty()) CosText("Nothing yet. Its owner hasn’t shared a library with this Home.", CosType.body(13, Cos.Muted), Modifier.padding(vertical = 10.dp))
            h.libraries.forEach { (n, a) ->
                Row(Modifier.fillMaxWidth().padding(vertical = 10.dp), horizontalArrangement = Arrangement.SpaceBetween) {
                    CosText(n, CosType.body(14, Cos.Text, FontWeight.SemiBold), Modifier.weight(1f))
                    Label(a, color = if (a == "Not shared") Cos.Muted else if (a.startsWith("Unscoped")) Cos.Attn else Cos.Remote)
                }; HRule()
            }
            Label("This connection", Modifier.padding(top = 20.dp, bottom = 6.dp)); HRule()
            facts.forEach { (k, v) ->
                Row(Modifier.fillMaxWidth().padding(vertical = 10.dp), horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                    CosText(k, CosType.body(13, Cos.Muted), Modifier.weight(1f)); CosText(v, CosType.body(13, Cos.Text), Modifier.weight(1.3f))
                }; HRule()
            }
        }
    }
    Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(top = LocalTopInset.current + 8.dp).padding(horizontal = 20.dp).padding(bottom = 28.dp).widthIn(max = if (wide) 960.dp else 640.dp)) {
        BackKey(Modifier.offset(x = (-8).dp), 44)
        if (homes.isEmpty()) {
            ScreenTitle("Trusted Homes", Modifier.padding(top = 4.dp))
            Unavailable("No other Homes shown here", "This app doesn’t list Trusted Homes yet. Connecting Homes and choosing what they may see are owner tasks in Helix Control, on the web.", Modifier.padding(top = 16.dp))
            return@Column
        }
        Label("${homes.size} connected · $shared sharing with you", Modifier.padding(top = 6.dp))
        ScreenTitle("Trusted Homes", Modifier.padding(top = 4.dp))
        CosText("Connecting to a Home and being shown its libraries are two separate decisions. A connected Home sees nothing until its owner chooses what to share.", CosType.body(13, Cos.Muted).copy(lineHeight = 19.sp), Modifier.padding(top = 8.dp))
        val list: @Composable ColumnScope.() -> Unit = {
            Label("Connected Homes", Modifier.padding(top = 20.dp, bottom = 8.dp)); HRule()
            homes.forEach { x ->
                val on = x.id == sel
                val s1 = if (!x.reachable) "Connected · not responding" else if (x.status == "legacy") "Connected · older Home-wide token" else "Connected"
                val s2 = when (x.permission) { Permission.Play -> "Sharing with you · browse and play"; Permission.View -> "Sharing with you · browse only"; Permission.Legacy -> "Sees everything · can’t be limited"; else -> "Nothing shared yet" }
                Column(Modifier.fillMaxWidth().background(if (on) Color(0x0FFFFFFF) else Color.Transparent).clickable(role = Role.Button) { sel = x.id }.padding(vertical = 12.dp, horizontal = 10.dp)) {
                    Row(verticalAlignment = Alignment.Bottom, horizontalArrangement = Arrangement.spacedBy(10.dp)) { CosText(x.name, CosType.body(16, Cos.Text, FontWeight.SemiBold)); Label("Since ${x.since}", Modifier.weight(1f)) }
                    Row(Modifier.padding(top = 6.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) { Dot(if (!x.reachable || x.status == "legacy") Cos.Attn else Cos.Ok); CosText(s1, CosType.body(12, Cos.Text)) }
                    Row(Modifier.padding(top = 4.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) { Dot(Cos.Remote, hollow = x.permission == Permission.None); CosText(s2, CosType.body(12, if (x.permission == Permission.None) Cos.Muted else Cos.Text)) }
                }
                HRule()
            }
            CosText("Inviting a Home, choosing what it may see, renewing its credential and ending a connection are owner tasks and live in Helix Control on a computer.", CosType.body(12, Cos.Muted).copy(lineHeight = 18.sp), Modifier.padding(top = 12.dp))
        }
        if (wide && h != null) Row(Modifier.padding(top = 4.dp), horizontalArrangement = Arrangement.spacedBy(28.dp)) {
            Column(Modifier.weight(1f), content = list); Column(Modifier.weight(1f).padding(top = 20.dp)) { detail(h) }
        } else { list(); if (h != null) Column(Modifier.padding(top = 20.dp)) { detail(h) } }
    }
}
