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
import androidx.compose.material.icons.automirrored.outlined.Logout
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
import kotlinx.coroutines.launch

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
fun DownloadsScreen(wide: Boolean) {
    val s = LocalSource.current; val nav = LocalNav.current
    val off = LocalOffline.current
    LaunchedEffect(off) { off?.refresh() }
    Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(top = LocalTopInset.current + 14.dp).padding(horizontal = if (wide) 28.dp else 20.dp).padding(bottom = 28.dp).widthIn(max = 720.dp)) {
        ScreenTitle("Downloads")
        if (off == null || !off.supported) {
            Unavailable("Downloads aren’t available here", if (off == null) "This build keeps no copies on the device." else "This device plays from your Home only.", Modifier.padding(top = 20.dp))
            return@Column
        }
        off.usage?.let { CosText(it, CosType.body(11, Cos.Muted, FontWeight.Medium).copy(letterSpacing = .6.sp), Modifier.padding(top = 6.dp)) }
        off.usedFraction?.let { f -> Box(Modifier.fillMaxWidth().padding(top = 10.dp).height(4.dp).background(Color(0x1AFFFFFF))) { Box(Modifier.fillMaxHeight().fillMaxWidth(f).background(Cos.Accent)) } }
        if (!off.homeReachable) Column(Modifier.fillMaxWidth().padding(top = 16.dp).background(Cos.Attn.copy(alpha = .08f), RoundedCornerShape(3.dp)).border(1.dp, Cos.AttnLine, RoundedCornerShape(3.dp)).padding(16.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) { Box(Modifier.size(8.dp).background(Cos.Attn, CircleShape)); Label("Home unreachable", color = Cos.Attn) }
            CosText("Your Home can’t be reached", CosType.title(24), Modifier.padding(top = 8.dp))
            CosText("Everything below still plays. What you watch is kept here and sent when you reconnect. Downloads that finish preparing, and permission renewals, wait until then.", CosType.body(13, Cos.Muted).copy(lineHeight = 19.sp), Modifier.padding(top = 6.dp))
        }
        off.notice?.let { n -> Row(Modifier.fillMaxWidth().padding(top = 16.dp).border(1.dp, Cos.AttnLine, RoundedCornerShape(3.dp)).padding(12.dp), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            Box(Modifier.padding(top = 6.dp).size(6.dp).background(Cos.Attn, CircleShape)); CosText(n, CosType.body(13)) } }
        off.conflicts.forEach { c -> Column(Modifier.fillMaxWidth().padding(top = 14.dp).background(Cos.Panel, RoundedCornerShape(3.dp)).border(1.dp, Cos.Line, RoundedCornerShape(3.dp)).padding(14.dp)) {
            CosText("TWO PLACES · ${c.label}", CosType.label.copy(color = Cos.Attn, letterSpacing = 1.2.sp, fontSize = 10.sp))
            CosText("Offline you reached ${c.deviceLabel}. Your Home has ${c.homeLabel}. Which should be kept?", CosType.body(17, Cos.Text, FontWeight.Medium), Modifier.padding(top = 8.dp))
            Thread(c.homeFraction, ThreadState.TwoPlaces, Modifier.padding(top = 16.dp, bottom = 6.dp), secondFraction = c.deviceFraction, showWords = false)
            Row(Modifier.padding(top = 14.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Key("Keep the Home’s", { off.resolve(c.key, keepDevice = false) }, Modifier.weight(1f), height = 48.dp, textSize = 13); Key("Use this device’s", { off.resolve(c.key, keepDevice = true) }, Modifier.weight(1f), KeyVariant.Primary, 48.dp, textSize = 13)
            }
        } }
        val busy = off.items.filter { it.status != OfflineStatus.Available && it.status != OfflineStatus.Expired }
        val ready = off.items.filter { it.status == OfflineStatus.Available || it.status == OfflineStatus.Expired }
        if (busy.isNotEmpty()) { Label("In progress", Modifier.padding(top = 24.dp, bottom = 2.dp)); busy.forEach { BusyRow(it, off) } }
        Label("Available offline", Modifier.padding(top = 24.dp, bottom = 2.dp))
        if (ready.isEmpty()) CosText("Nothing downloaded yet. Open a title and choose Download.", CosType.body(14, Cos.Muted), Modifier.padding(vertical = 14.dp))
        ready.forEach { d ->
            val t = d.titleId?.let { s.title(it) }
            Row(Modifier.fillMaxWidth().padding(vertical = 12.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                Box(Modifier.width(104.dp).aspectRatio(16f / 9f).clip(RoundedCornerShape(2.dp)).background(tint(t?.hue ?: 0f)).clickable(enabled = d.status == OfflineStatus.Available) { nav.push(PhoneRoute.Player(d.titleId ?: d.playId, play = d.playId.takeIf { it != d.titleId })) }, contentAlignment = Alignment.Center) {
                    if (t != null) ArtImage(t.art.thumb, Modifier.fillMaxSize(), decodeWidth = 320); Glyph(Icons.Filled.PlayArrow, 22.dp)
                }
                Column(Modifier.weight(1f).clickable(enabled = t != null) { t?.let { nav.push(PhoneRoute.Detail(it.id)) } }) {
                    CosText(d.title, CosType.body(15, Cos.Text, FontWeight.SemiBold), maxLines = 1)
                    Thread(d.watched ?: 0f, if (d.attention) ThreadState.Waiting else ThreadState.OnDevice, Modifier.padding(top = 9.dp, bottom = 7.dp), showWords = false)
                    CosText(d.caption, CosType.body(11, if (d.attention) Cos.Attn else Cos.Muted, FontWeight.Medium).copy(letterSpacing = .4.sp))
                }
                SmallKey(Icons.Outlined.DeleteOutline, "Remove download of ${d.title}") { off.remove(d.key) }
            }
            HRule()
        }
        Label("Download settings", Modifier.padding(top = 26.dp, bottom = 2.dp))
        Row(Modifier.fillMaxWidth().heightIn(min = 52.dp).clickable(role = Role.Switch) { off.wifiOnly = !off.wifiOnly }, verticalAlignment = Alignment.CenterVertically) { CosText("Only on Wi-Fi", CosType.body(15, Cos.Text, FontWeight.Medium), Modifier.weight(1f)); Toggle(off.wifiOnly) }; HRule()
        if (off.limitOptions.isNotEmpty()) { CosText("Storage limit", CosType.body(13, Cos.Muted), Modifier.padding(top = 14.dp, bottom = 8.dp)); Segmented(off.limitOptions, off.limitIndex) { off.limitIndex = it } }
        CosText("Downloads are encrypted on this device and private to you; another member signed in here can’t see or open them. This protects them at rest. It is not copy protection. Your Home can end a download’s permission, and this device finds out the next time it connects.", CosType.body(12, Cos.Muted).copy(lineHeight = 19.sp), Modifier.padding(top = 18.dp))
        off.footnote?.let { CosText(it, CosType.body(11, Cos.Dim), Modifier.padding(top = 24.dp)) }
    }
}

@Composable
private fun BusyRow(d: OfflineItem, off: CinemaOffline) {
    val s = LocalSource.current; val nav = LocalNav.current
    val t = d.titleId?.let { s.title(it) }
    Column(Modifier.fillMaxWidth().padding(vertical = 12.dp)) {
        Row(Modifier.clickable(enabled = t != null) { t?.let { nav.push(PhoneRoute.Detail(it.id)) } }, verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            Box(Modifier.width(104.dp).aspectRatio(16f / 9f).clip(RoundedCornerShape(2.dp)).background(tint(t?.hue ?: 0f))) { if (t != null) ArtImage(t.art.thumb, Modifier.fillMaxSize(), decodeWidth = 320) }
            Column(Modifier.weight(1f)) {
                CosText(d.title, CosType.body(15, Cos.Text, FontWeight.SemiBold), maxLines = 1)
                CosText(d.caption, CosType.body(11, when { d.status == OfflineStatus.Failed -> Cos.Bad; d.attention -> Cos.Attn; d.status == OfflineStatus.Paused -> Cos.Muted; else -> Cos.Accent }, FontWeight.Medium).copy(letterSpacing = .4.sp), Modifier.padding(top = 4.dp))
            }
            when (d.status) {
                OfflineStatus.Paused -> SmallKey(Icons.Filled.PlayArrow, "Resume") { off.resume(d.key) }
                OfflineStatus.Failed -> SmallKey(Icons.Outlined.Refresh, "Try again") { off.resume(d.key) }
                OfflineStatus.Downloading -> SmallKey(Icons.Filled.Pause, "Pause") { off.pause(d.key) }
                else -> SmallKey(Icons.Outlined.Close, "Cancel download") { off.remove(d.key) }
            }
        }
        Box(Modifier.fillMaxWidth().padding(top = 12.dp).height(4.dp).background(Color(0x1AFFFFFF))) {
            val f = d.fraction
            if (f == null) Box(Modifier.fillMaxHeight().fillMaxWidth(.3f).offset(x = 90.dp).background(Cos.Accent.copy(alpha = .8f)))
            else Box(Modifier.fillMaxHeight().fillMaxWidth(f).background(if (d.status == OfflineStatus.Failed) Cos.Bad else Cos.Accent))
        }
    }
    HRule()
}

/** Who is signed in here and where, from the account when there is one. */
@Composable
private fun whoAndWhere(): Pair<Member, String> {
    val s = LocalSource.current; val account = LocalAccount.current
    val me = currentMember(account, s) ?: Member("", "You", "Member", me = true)
    val home = (account?.entry as? EntryState.Ready)?.home ?: s.homes().firstOrNull { it.id == "home" }?.name ?: "This Home"
    return me to home
}

@Composable
fun YouScreen(wide: Boolean) {
    val s = LocalSource.current; val nav = LocalNav.current; val account = LocalAccount.current
    val off = LocalOffline.current?.takeIf { it.supported }; val connect = LocalConnect.current
    var confirm by remember { mutableStateOf(false) }
    val panel = wide && androidx.compose.ui.platform.LocalConfiguration.current.screenWidthDp >= 840
    val (me, home) = whoAndWhere()
    val others = s.homes().count { it.id != "home" }
    val adminHealth by produceState<Intel<HomeHealth>?>(null, s) { value = s.administration.health() }
    val rows = buildList {
        add(Triple(Icons.Outlined.BookmarkBorder, "Watchlist" to "${s.watchlist().size} titles", { nav.top(PhoneRoute.Library("watchlist")) }))
        add(Triple(Icons.Outlined.History, "History" to "Everything you’ve started", { nav.top(PhoneRoute.Library("history")) }))
        if (off != null) add(Triple(Icons.Outlined.FileDownload, "Downloads" to "${off.items.count { it.status == OfflineStatus.Available }} on this device", { nav.top(PhoneRoute.Downloads) }))
        if (connect != null) add(Triple(Icons.Outlined.Cast, "Helix Connect" to connect.receivers.count { it.ready }.let { n -> if (n == 0) "Play on your own televisions" else "$n television${if (n == 1) "" else "s"} ready" }, { nav.push(PhoneRoute.Devices) }))
        add(Triple(Icons.Outlined.Home, "Trusted Homes" to (if (others > 0) "$others connected" else "Other Homes you’re connected to"), { nav.push(PhoneRoute.TrustedHomes) }))
        // Administrators only: the Home answers 403 to anyone else, and the row then never appears. Read only here; changes are made on the web.
        (adminHealth as? Intel.Ok<HomeHealth>)?.value?.let { h -> add(Triple(Icons.Outlined.Home, "Home health" to (if (h.level == HealthLevel.Unknown) "Not checked yet" else h.counts.substringBefore(":")), { nav.push(PhoneRoute.HomeHealth) })) }
        add(Triple(Icons.Outlined.Tune, "Settings" to "This device, televisions, your session", { nav.push(PhoneRoute.Settings) }))
        add(Triple(Icons.Outlined.Group, "Switch member" to "", { account?.addMember() ?: nav.top(PhoneRoute.Members) }))
        add(Triple(Icons.AutoMirrored.Outlined.Logout, "Sign out" to "Signs you out of this device", { confirm = true }))
    }
    Box(Modifier.fillMaxSize()) {
        Row(Modifier.fillMaxSize()) {
        Column((if (panel) Modifier.weight(1f).fillMaxHeight() else Modifier.fillMaxSize()).verticalScroll(rememberScrollState()).padding(top = LocalTopInset.current + 14.dp).padding(horizontal = 20.dp).padding(bottom = 28.dp).widthIn(max = 640.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(14.dp)) {
                Box(Modifier.size(60.dp).background(tint(215f, .3f), RoundedCornerShape(2.dp)), contentAlignment = Alignment.Center) { CosText(me.name.take(1), CosType.body(24, Cos.Text, FontWeight.SemiBold)) }
                Column { CosText(me.name, CosType.title(30)); CosText("${home.uppercase()} · ${me.role.uppercase()}", CosType.body(11, Cos.Muted, FontWeight.Medium), Modifier.padding(top = 2.dp)) }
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
        if (confirm) SignOutSheet({ confirm = false })
    }
}

@Composable
private fun SignOutSheet(onClose: () -> Unit) {
    val account = LocalAccount.current; val nav = LocalNav.current
    val (me, home) = whoAndWhere()
    BottomSheet(onClose) {
        Label("Sign out", Modifier.padding(top = 14.dp)); CosText("Sign ${me.name} out of this device?", CosType.title(24), Modifier.padding(top = 6.dp, bottom = 8.dp))
        CosText("You’ll need your password, or another member’s device, to sign in to $home here again.", CosType.body(14, Cos.Muted), Modifier.padding(bottom = 14.dp))
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Key("Cancel", onClose, Modifier.weight(1f), height = 52.dp)
            Key("Sign out", { onClose(); account?.signOut() ?: nav.top(PhoneRoute.Members) }, Modifier.weight(1f), KeyVariant.Attn, 52.dp)
        }
    }
}

@Composable
fun SettingsScreen(wide: Boolean) {
    val s = LocalSource.current; val account = LocalAccount.current; val nav = LocalNav.current
    val off = LocalOffline.current?.takeIf { it.supported }
    var sheet by remember { mutableStateOf<String?>(null) }
    val (me, home) = whoAndWhere()
    val reachable = s.homeState() != HomeState.Unreachable
    Box(Modifier.fillMaxSize()) {
    Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(top = LocalTopInset.current + 8.dp).padding(horizontal = 20.dp).padding(bottom = 28.dp).widthIn(max = 640.dp)) {
        BackKey(Modifier.offset(x = (-8).dp), 44)
        ScreenTitle("Settings", Modifier.padding(top = 4.dp))
        Box(Modifier.padding(top = 14.dp).fillMaxWidth().height(1.dp).background(Cos.Line))
        data class Row3(val l: String, val d: String, val v: String? = null, val vc: Color = Cos.Muted, val go: (() -> Unit)? = null)
        buildList {
            add(Row3("This device", "Signed in as ${me.name} · $home", if (reachable) "CONNECTED" else "CAN’T REACH", if (reachable) Cos.Ok else Cos.Attn))
            off?.let { add(Row3("Storage", "Downloads are encrypted and private to you.", it.usage?.substringAfter("USING ")?.substringBefore(" ON")?.substringBefore(" OF"))) }
            if (account != null) add(Row3("Sign in a television", "Enter the code your television shows.", go = { sheet = "pair" }))
            add(Row3("Switch member", "Each member keeps their own place.", go = { account?.addMember() ?: nav.top(PhoneRoute.Members) }))
            add(Row3("Sign out", "Signs ${me.name} out of this device.", go = { sheet = "signout" }))
            if (account != null) add(Row3("Use a different Home", "Forgets $home on this device.", go = { sheet = "forget" }))
        }.forEach { r ->
            Row(Modifier.fillMaxWidth().heightIn(min = 60.dp).clickable(enabled = r.go != null) { r.go?.invoke() }.padding(vertical = 8.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                Column(Modifier.weight(1f)) { CosText(r.l, CosType.body(15, Cos.Text, FontWeight.SemiBold)); CosText(r.d, CosType.body(12, Cos.Muted).copy(lineHeight = 17.sp)) }
                r.v?.let { CosText(it, CosType.body(11, r.vc, FontWeight.Medium)) }
                if (r.go != null) Glyph(Icons.Outlined.ChevronRight, 20.dp, Cos.Dim)
            }
            HRule()
        }
        CosText("Font licences: Hanken Grotesk and Geist Mono, SIL Open Font License 1.1.", CosType.body(11, Cos.Dim), Modifier.padding(top = 20.dp))
    }
    when (sheet) {
        "pair" -> account?.let { PairTelevisionSheet(it) { sheet = null } }
        "signout" -> SignOutSheet { sheet = null }
        "forget" -> BottomSheet({ sheet = null }) {
            Label("Use a different Home", Modifier.padding(top = 14.dp)); CosText("Forget $home on this device?", CosType.title(24), Modifier.padding(top = 6.dp, bottom = 8.dp))
            CosText("Everyone signed in here is signed out. You can connect again with the Home’s address.", CosType.body(14, Cos.Muted), Modifier.padding(bottom = 14.dp))
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) { Key("Cancel", { sheet = null }, Modifier.weight(1f), height = 52.dp); Key("Forget this Home", { sheet = null; account?.forgetHome() }, Modifier.weight(1f), KeyVariant.Attn, 52.dp) }
        }
    }
    }
}

/** Phone side of television sign-in: look the code up on the Home, then approve or refuse that television. */
@Composable
private fun PairTelevisionSheet(account: CinemaAccount, onClose: () -> Unit) {
    val scope = rememberCoroutineScope()
    var code by remember { mutableStateOf("") }
    var found by remember { mutableStateOf<TelevisionRequest?>(null) }
    var busy by remember { mutableStateOf(false) }
    var msg by remember { mutableStateOf<String?>(null) }
    var done by remember { mutableStateOf<String?>(null) }
    BottomSheet(onClose) {
        Label("Sign in a television", Modifier.padding(top = 14.dp))
        val d = done
        if (d != null) { CosText(d, CosType.title(24), Modifier.padding(top = 6.dp, bottom = 14.dp)); Key("Done", onClose, Modifier.fillMaxWidth(), KeyVariant.Primary, 52.dp); return@BottomSheet }
        val f = found
        if (f == null) {
            CosText("Enter the code on the television", CosType.title(24), Modifier.padding(top = 6.dp, bottom = 12.dp))
            Field(code, { code = it.uppercase().filter { c -> c.isLetterOrDigit() || c == '-' }.take(9); msg = null }, "K7M-2QD", Modifier.fillMaxWidth(), mono = true, error = msg != null)
            msg?.let { CosText(it, CosType.body(13, Cos.Attn), Modifier.padding(top = 8.dp)) }
            Key(if (busy) "Looking it up…" else "Continue", {
                busy = true; scope.launch { account.lookupTelevision(code.trim()).onSuccess { found = it }.onFailure { msg = it.message ?: "That code didn’t match a television waiting to sign in." }; busy = false }
            }, Modifier.fillMaxWidth().padding(top = 14.dp), KeyVariant.Primary, 52.dp, enabled = code.count { it.isLetterOrDigit() } >= 6 && !busy)
        } else {
            CosText("Sign in “${f.deviceName}”?", CosType.title(24), Modifier.padding(top = 6.dp, bottom = 8.dp))
            CosText("It will be signed in as you, with its own session. You can end it later from your Home.", CosType.body(14, Cos.Muted), Modifier.padding(bottom = 14.dp))
            msg?.let { CosText(it, CosType.body(13, Cos.Attn), Modifier.padding(bottom = 8.dp)) }
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Key("Don’t allow", { busy = true; scope.launch { account.decideTelevision(code.trim(), false).onSuccess { done = "The television was not signed in." }.onFailure { msg = it.message }; busy = false } }, Modifier.weight(1f), height = 52.dp, enabled = !busy)
                Key("Sign it in", { busy = true; scope.launch { account.decideTelevision(code.trim(), true).onSuccess { done = "“${f.deviceName}” is signed in." }.onFailure { msg = it.message }; busy = false } }, Modifier.weight(1f), KeyVariant.Primary, 52.dp, enabled = !busy)
            }
        }
    }
}

/** Tablet-only: Helix Connect and the settings that matter here sit beside the You list (prototype: Tablet, Connect). */
@Composable
fun TabletConnectSettings(modifier: Modifier) {
    val nav = LocalNav.current; val connect = LocalConnect.current
    Column(modifier.verticalScroll(rememberScrollState()).padding(top = LocalTopInset.current + 14.dp, end = 24.dp, bottom = 28.dp)) {
        Column(Modifier.fillMaxWidth().background(Cos.Panel).border(1.dp, Cos.Line).padding(18.dp)) {
            Label("Helix Connect" + (connect?.badge?.let { " · $it" } ?: ""))
            CosText("Send what you’re watching to one of your own televisions. This tablet becomes the remote.", CosType.body(13, Cos.Muted).copy(lineHeight = 19.sp), Modifier.padding(top = 6.dp))
            if (connect == null) { CosText("Not available in this build.", CosType.body(13, Cos.Muted), Modifier.padding(top = 14.dp)); return@Column }
            connect.Drive()
            CosText(when (val l = connect.link) { is ConnectLink.Active -> "Playing on ${l.receiver}"; is ConnectLink.Pending -> "Asking ${l.receiver}…"; is ConnectLink.Lost -> "Lost contact with ${l.receiver}"; else -> "Nothing is playing elsewhere" }, CosType.title(22), Modifier.padding(top = 14.dp))
            connect.receivers.forEach { d ->
                Row(Modifier.fillMaxWidth().heightIn(min = 60.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                    Glyph(Icons.Outlined.Tv, 20.dp, Cos.Muted)
                    Column(Modifier.weight(1f)) { CosText(d.name, CosType.body(14, Cos.Text, FontWeight.SemiBold)); CosText(d.status, CosType.body(12, Cos.Muted)) }
                    Key(if (d.ready) "Choose" else "Unavailable", { nav.push(PhoneRoute.Devices) }, variant = if (d.ready) KeyVariant.Primary else KeyVariant.Default, height = 40.dp, enabled = d.ready)
                }
                HRule()
            }
            connect.status?.let { CosText(it, CosType.body(12, Cos.Muted), Modifier.padding(top = 10.dp)) }
        }
    }
}
