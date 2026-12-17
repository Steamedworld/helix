package app.helix.cinema.phone

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.PlayArrow
import androidx.compose.material.icons.outlined.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.helix.cinema.*
import kotlinx.coroutines.delay

@Composable fun HRule(modifier: Modifier = Modifier) = Box(modifier.fillMaxWidth().height(1.dp).background(Color(0x0FFFFFFF)))

@Composable
fun BackKey(modifier: Modifier = Modifier, size: Int = 44, onBack: (() -> Unit)? = null) {
    val nav = LocalNav.current
    Box(modifier.size(size.dp).background(Color(0x99050506), RoundedCornerShape(2.dp)).border(1.dp, Cos.Line, RoundedCornerShape(2.dp)).semantics { contentDescription = "Back" }.clickable(role = Role.Button) { onBack?.invoke() ?: nav.back() }, contentAlignment = Alignment.Center) { Glyph(Icons.Outlined.ChevronLeft, 20.dp) }
}

@Composable
fun DetailScreen(r: PhoneRoute.Detail, wide: Boolean) {
    val s = LocalSource.current; val nav = LocalNav.current; val top = LocalTopInset.current
    val t = s.title(r.id)
    // Asked again when the title appears, and when a series is still without its episodes.
    LaunchedEffect(r.id, t == null, t?.let { it.kind == TitleKind.Series && it.seasons.isEmpty() } == true) { s.ensureTitle(r.id) }
    if (t == null) {
        Column(Modifier.fillMaxSize().padding(top = top + 8.dp).padding(horizontal = 20.dp)) {
            BackKey(Modifier.offset(x = (-8).dp))
            if (s.homeState() == HomeState.Unreachable) Unavailable("Can’t reach your Home", s.unavailableReason() ?: "This title can’t be loaded right now.", Modifier.padding(top = 40.dp), "Try again" to { s.reload() })
            else Spinner(Modifier.padding(top = 80.dp).align(Alignment.CenterHorizontally))
        }
        return
    }
    val p = s.progress(t.id)
    val offline = LocalOffline.current?.takeIf { it.supported }
    val connect = LocalConnect.current
    var sheet by remember(r) { mutableStateOf(r.sheet) }
    val series = t.kind == TitleKind.Series
    val allEps = t.seasons.flatten()
    val curEp = p?.episode?.let { (sn, en) -> allEps.firstOrNull { it.season == sn && it.number == en } }
    var season by remember(t.id) { mutableIntStateOf(t.seasons.indexOfFirst { l -> l.any { it == curEp } }.coerceAtLeast(0)) }
    // What plays: a film is its own media item; a series plays the episode it resumes at, else the first playable one.
    val target: String? = t.playTarget(p)
    val dl = target?.let { offline?.itemFor(it) }
    val onPhone = dl?.status == OfflineStatus.Available || s.leases().any { it.titleId == t.id && it.state == LeaseState.Done }
    val inList = t.id in s.watchlist()
    val homes = s.homes()
    val remote = "home" !in t.sources
    val homeReachable = s.homeState() != HomeState.Unreachable && homes.firstOrNull { it.id in t.sources }?.reachable != false
    val canPlay = (homeReachable || onPhone) && target != null
    val heroH = if (wide) 420.dp else 330.dp
    val split = wide && androidx.compose.ui.platform.LocalConfiguration.current.screenWidthDp >= 840
    val playRoute = { id: String? -> PhoneRoute.Player(t.id, play = id?.takeIf { it != t.id }) }
    val head: @Composable ColumnScope.() -> Unit = {
                CosText((if (series) "SERIES" else "FILM") + (t.genre.takeIf { it.isNotBlank() }?.let { " · " + it.uppercase() } ?: ""), CosType.label.copy(fontSize = 10.sp, letterSpacing = 1.4.sp, color = Cos.Accent))
                CosText(t.title, CosType.display(if (wide) 52 else 40), Modifier.padding(top = 8.dp, bottom = 10.dp))
                Row(horizontalArrangement = Arrangement.spacedBy(10.dp), verticalAlignment = Alignment.CenterVertically) {
                    if (t.year > 0) CosText("${t.year}", CosType.body(13, Cos.Muted))
                    if (series) { if (allEps.isNotEmpty()) CosText("${allEps.size} episodes", CosType.body(13, Cos.Muted)) } else if (t.runtimeMin > 0) CosText(runLabel(t.runtimeMin), CosType.body(13, Cos.Muted))
                    if (t.quality.isNotBlank()) Box(Modifier.border(1.dp, Cos.Line, RoundedCornerShape(2.dp)).padding(horizontal = 5.dp, vertical = 1.dp)) { CosText(t.quality, CosType.mono.copy(fontSize = 10.sp, color = Cos.Text, fontWeight = FontWeight.Medium)) }
                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(5.dp)) {
                        Box(Modifier.size(6.dp).background(if (remote) Cos.Remote else Cos.Ok, CircleShape)); CosText(if (remote) homes.firstOrNull { it.id in t.sources }?.name ?: "Another Home" else "This Home", CosType.body(13, Cos.Muted))
                    }
                }
                if (p != null && p.fraction > 0f && p.state != ThreadState.Watched) Thread(p.fraction, p.state, Modifier.padding(top = 16.dp), secondFraction = p.secondFraction, minutesLeft = p.minutesLeft,
                    words = p.episode?.let { "S${it.first} E${it.second} · ${p.minutesLeft} min left" })
                val label = when { !canPlay -> if (target == null) "Nothing to play yet" else "Can’t reach this Home"; p != null && p.fraction in .001f..0.999f -> "Resume" + (p.episode?.let { " · S${it.first} E${it.second}" } ?: "") + " · ${p.minutesLeft} min left"; else -> "Play" }
                Key(label, { nav.push(playRoute(target)) }, Modifier.fillMaxWidth().padding(top = 16.dp), KeyVariant.Primary, 54.dp, enabled = canPlay, icon = { Glyph(Icons.Filled.PlayArrow, 20.dp, Cos.OnAccent) }, textSize = 16)
                Row(Modifier.padding(top = 8.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    ActionKey(if (inList) Icons.Outlined.Bookmark else Icons.Outlined.BookmarkBorder, "Watchlist", Modifier.weight(1f), on = inList) { s.toggleWatchlist(t.id) }
                    if (offline != null && target != null && !remote) ActionKey(if (onPhone) Icons.Outlined.CheckBox else Icons.Outlined.FileDownload, if (onPhone) "On this device" else if (series) "Download episode" else "Download", Modifier.weight(1f), on = onPhone) { if (dl == null && homeReachable) sheet = "quality" }
                    if (connect != null && target != null) ActionKey(Icons.Outlined.Cast, "Play on TV", Modifier.weight(1f)) { sheet = "connect" }
                }
                if (dl != null && dl.status != OfflineStatus.Available && offline != null) DownloadCard(dl, offline)
                if (!canPlay && target != null) CosText(s.unavailableReason() ?: "Your Home can’t be reached. Downloaded titles still play.", CosType.body(13, Cos.Attn), Modifier.padding(top = 12.dp))
                if (remote && offline != null) CosText("Titles from another Home can’t be downloaded.", CosType.body(12, Cos.Muted), Modifier.padding(top = 10.dp))
    }
    val body: @Composable ColumnScope.() -> Unit = {
                if (t.synopsis.isNotBlank()) CosText(t.synopsis, CosType.body(15), Modifier.padding(top = 18.dp))
                listOf(t.director, t.country).filter { it.isNotBlank() }.joinToString(" · ").takeIf { it.isNotBlank() }?.let { line ->
                    CosText(if (line.startsWith("Created") || line.startsWith("Directed")) line else (if (series) "Created by " else "Directed by ") + line, CosType.body(13, Cos.Muted), Modifier.padding(top = 8.dp))
                }
                if (series && t.seasons.isNotEmpty()) {
                    Row(Modifier.fillMaxWidth().padding(top = 24.dp, bottom = 6.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                        Box(Modifier.weight(1f)) { Label("Episodes") }
                        Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(6.dp)) { t.seasons.forEachIndexed { i, l ->
                            val on = i == season
                            Box(Modifier.height(32.dp).background(if (on) Cos.Accent else Color.Transparent, RoundedCornerShape(2.dp)).border(1.dp, if (on) Cos.Accent else Cos.Line, RoundedCornerShape(2.dp)).clickable { season = i }.padding(horizontal = 10.dp), contentAlignment = Alignment.Center) { CosText("S${l.firstOrNull()?.season ?: (i + 1)}", CosType.label.copy(fontSize = 10.sp, color = if (on) Cos.OnAccent else Cos.Muted)) }
                        } }
                    }
                    t.seasons.getOrNull(season)?.forEach { e ->
                        val cur = p?.episode == (e.season to e.number)
                        val watched = if (e.id != null) e.watched else p?.episode?.let { ep -> e.season < ep.first || (e.season == ep.first && e.number < ep.second) } == true
                        val frac = if (e.id != null) (if (e.watched) 1f else e.fraction ?: 0f) else if (watched) 1f else if (cur) (p?.fraction ?: 0f) else 0f
                        val playable = canPlay && e.playable
                        Row(Modifier.fillMaxWidth().heightIn(min = 72.dp).clickable(enabled = playable) { nav.push(playRoute(e.id ?: t.id)) }.padding(vertical = 8.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                            Box(Modifier.width(104.dp).aspectRatio(16f / 9f).then(if (cur) Modifier.border(2.dp, Cos.Text, RoundedCornerShape(2.dp)).padding(2.dp) else Modifier).clip(RoundedCornerShape(2.dp)).background(tint(t.hue, .2f))) {
                                ArtImage(t.art.thumb, Modifier.fillMaxSize(), decodeWidth = 320)
                                Box(Modifier.align(Alignment.BottomStart).fillMaxWidth().height(3.dp).background(Color(0x99000000))) { Box(Modifier.fillMaxHeight().fillMaxWidth(frac).background(if (watched) Cos.Muted else Cos.Accent)) }
                            }
                            Column(Modifier.weight(1f)) {
                                CosText("%02d · %s".format(e.number, e.title), CosType.body(14, if (e.playable) Cos.Text else Cos.Muted, FontWeight.SemiBold), maxLines = 1)
                                CosText(when { !e.playable -> "Not available"; watched -> "Watched"; cur -> "${p?.minutesLeft} min left"; e.runtimeMin > 0 -> "${e.runtimeMin} min"; else -> "" }, CosType.body(11, Cos.Muted, FontWeight.Medium), Modifier.padding(top = 3.dp))
                            }
                        }
                        HRule()
                    }
                }
                Label("Editions & sources", Modifier.padding(top = 24.dp, bottom = 2.dp))
                val eds = t.editions.ifEmpty { listOf(Edition("Standard", t.quality)) }
                t.sources.forEach { sid -> val h = homes.firstOrNull { it.id == sid }; eds.take(if (t.sources.size > 1) 1 else 2).forEach { ed ->
                    Row(Modifier.fillMaxWidth().heightIn(min = 48.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                        Box(Modifier.size(6.dp).background(if (sid == "home") Cos.Ok else Cos.Remote, CircleShape))
                        Row(Modifier.weight(1f)) { CosText(h?.name ?: if (sid == "home") "This Home" else "Another Home", CosType.body(14, Cos.Text, FontWeight.SemiBold)); CosText(" · ${ed.name}", CosType.body(14)) }
                        CosText(ed.spec.substringBefore(" ·"), CosType.body(11, Cos.Muted, FontWeight.Medium))
                    }; HRule()
                } }
                if (t.cast.isNotEmpty()) {
                    Label("Cast", Modifier.padding(top = 24.dp, bottom = 8.dp))
                    Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(14.dp)) {
                        t.cast.forEach { c -> Column(Modifier.width(92.dp)) {
                            Box(Modifier.size(92.dp).background(Cos.Fill, RoundedCornerShape(2.dp)), contentAlignment = Alignment.Center) { CosText(c.name.split(" ").mapNotNull { it.firstOrNull() }.take(2).joinToString(""), CosType.body(20, Cos.Muted, FontWeight.SemiBold)) }
                            CosText(c.name, CosType.body(12, Cos.Text, FontWeight.SemiBold), Modifier.padding(top = 6.dp)); CosText(c.role, CosType.body(11, Cos.Muted))
                        } }
                    }
                }
                // Wave VIII-Q: connections and similar titles, only when the Home has Helix Intelligence on.
                if (LocalIntelCaps.current.let { it.enabled && it.constellations }) {
                    Key("Explore connections", { nav.push(PhoneRoute.Constellation("title:${t.id}")) }, Modifier.padding(top = 24.dp).fillMaxWidth())
                }
                SimilarTitles(t.id) { nav.push(PhoneRoute.Detail(it)) }
                // Wave XI-D: published Cultural context; renders nothing unless the Home answers with it.
                CulturalContextSection(t.id, nav)
    }
    Box(Modifier.fillMaxSize()) {
        if (split) Row(Modifier.fillMaxSize()) {
            Box(Modifier.weight(1f).fillMaxHeight().background(tint(t.hue))) {
                Stage(t, Modifier.fillMaxSize(), cardTop = top + 56.dp, cardWidthFraction = .86f)
                Box(Modifier.fillMaxSize().background(Brush.verticalGradient(0f to Cos.Bg.copy(alpha = .6f), .2f to Color.Transparent, .3f to Color.Transparent, .72f to Cos.Bg.copy(alpha = .86f), 1f to Cos.Bg)))
                BackKey(Modifier.padding(start = 14.dp, top = top + 8.dp))
                Column(Modifier.align(Alignment.BottomStart).padding(horizontal = 32.dp).padding(bottom = 32.dp), content = head)
            }
            Column(Modifier.weight(1f).fillMaxHeight().verticalScroll(rememberScrollState()).padding(horizontal = 32.dp).padding(top = top + 28.dp, bottom = 36.dp), content = body)
        } else Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState())) {
            Box(Modifier.fillMaxWidth().height(heroH).background(tint(t.hue))) {
                Stage(t, Modifier.fillMaxSize(), cardTop = top + 56.dp, cardWidthFraction = if (wide) .6f else 1f, cardAlign = if (wide) Alignment.End else Alignment.CenterHorizontally)
                Box(Modifier.fillMaxSize().background(Brush.verticalGradient(0f to Cos.Bg.copy(alpha = .6f), .24f to Color.Transparent, .3f to Color.Transparent, .6f to Cos.Bg.copy(alpha = .5f), 1f to Cos.Bg)))
                BackKey(Modifier.padding(start = 14.dp, top = top + 8.dp))
            }
            Column(Modifier.padding(horizontal = 20.dp).padding(bottom = 36.dp).offset(y = (-64).dp).widthIn(max = 720.dp)) { head(); body() }
        }
        if (sheet == "connect" && connect != null && target != null) ConnectSheet(t, connect, onClose = { sheet = null }) { rid ->
            val runtimeSec = (if (series) (curEp?.runtimeMin ?: t.runtimeMin) else t.runtimeMin) * 60.0
            connect.send(rid, target, (p?.takeIf { it.state != ThreadState.Watched }?.fraction ?: 0f) * runtimeSec)
            sheet = null; nav.push(PhoneRoute.Remote(t.id, play = target.takeIf { it != t.id }))
        }
        if (sheet == "quality" && offline != null && target != null) QualitySheet(t, target, offline, onClose = { sheet = null }) { tier ->
            val ep = if (series) allEps.firstOrNull { (it.id ?: t.id) == target }?.let { " · S${it.season} E${it.number}" } ?: "" else ""
            offline.download(target, t.title + ep, tier.id); sheet = null
        }
    }
}

@Composable
private fun ActionKey(icon: androidx.compose.ui.graphics.vector.ImageVector, label: String, modifier: Modifier, on: Boolean = false, onClick: () -> Unit) =
    Column(modifier.height(60.dp).background(Cos.Fill, RoundedCornerShape(2.dp)).border(1.dp, if (on) Cos.Accent else Cos.Line, RoundedCornerShape(2.dp)).clickable(role = Role.Button, onClick = onClick), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(4.dp, Alignment.CenterVertically)) {
        Glyph(icon, 20.dp, if (on) Cos.Accent else Cos.Text); CosText(label, CosType.body(11, if (on) Cos.Accent else Cos.Text, FontWeight.SemiBold))
    }

@Composable
private fun DownloadCard(d: OfflineItem, offline: CinemaOffline) {
    Column(Modifier.fillMaxWidth().padding(top = 12.dp).background(Cos.Panel, RoundedCornerShape(3.dp)).border(1.dp, if (d.attention) Cos.AttnLine else Cos.Line, RoundedCornerShape(3.dp)).padding(14.dp)) {
        Row(verticalAlignment = Alignment.Bottom) {
            CosText(when (d.status) { OfflineStatus.Paused -> "Paused"; OfflineStatus.Failed -> "Download failed"; OfflineStatus.Preparing -> "Preparing on your Home"; OfflineStatus.Waiting -> "Waiting"; OfflineStatus.Expired -> "Permission ended"; else -> "Downloading" }, CosType.body(14, Cos.Text, FontWeight.SemiBold), Modifier.weight(1f))
            d.fraction?.let { CosText("${(it * 100).toInt()}%", CosType.body(11, Cos.Muted, FontWeight.Medium)) }
        }
        Box(Modifier.fillMaxWidth().padding(top = 10.dp).height(4.dp).background(Color(0x1AFFFFFF))) { Box(Modifier.fillMaxHeight().fillMaxWidth(d.fraction ?: 0f).background(if (d.status == OfflineStatus.Failed) Cos.Bad else Cos.Accent)) }
        CosText(d.caption, CosType.body(11, if (d.attention) Cos.Attn else Cos.Muted, FontWeight.Medium).copy(letterSpacing = .4.sp), Modifier.padding(top = 8.dp))
        Row(Modifier.padding(top = 10.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            when (d.status) {
                OfflineStatus.Paused, OfflineStatus.Failed -> Key(if (d.status == OfflineStatus.Failed) "Try again" else "Resume", { offline.resume(d.key) }, Modifier.weight(1f), height = 44.dp, textSize = 13)
                OfflineStatus.Downloading, OfflineStatus.Waiting, OfflineStatus.Preparing -> Key("Pause", { offline.pause(d.key) }, Modifier.weight(1f), height = 44.dp, textSize = 13)
                else -> {}
            }
            Key("Cancel", { offline.remove(d.key) }, Modifier.weight(1f), height = 44.dp, textSize = 13)
        }
    }
}

@Composable
fun BottomSheet(onClose: () -> Unit, content: @Composable ColumnScope.() -> Unit) {
    Box(Modifier.fillMaxSize().background(Color(0x99000000)).clickable(indication = null, interactionSource = remember { androidx.compose.foundation.interaction.MutableInteractionSource() }, onClick = onClose)) {
        Column(Modifier.align(Alignment.BottomCenter).widthIn(max = 560.dp).fillMaxWidth().background(Cos.Panel, RoundedCornerShape(topStart = 3.dp, topEnd = 3.dp)).border(1.dp, Cos.Line, RoundedCornerShape(topStart = 3.dp, topEnd = 3.dp))
            .clickable(indication = null, interactionSource = remember { androidx.compose.foundation.interaction.MutableInteractionSource() }) {}.navigationBarsPadding().padding(horizontal = 20.dp).padding(top = 10.dp, bottom = 20.dp)) {
            Box(Modifier.align(Alignment.CenterHorizontally).size(40.dp, 3.dp).background(Color(0x33FFFFFF)))
            content()
        }
    }
}

@Composable
private fun QualitySheet(t: CinemaTitle, playId: String, offline: CinemaOffline, onClose: () -> Unit, onPick: (OfflineTier) -> Unit) {
    val tiers by produceState<List<OfflineTier>?>(null, playId) { value = runCatching { offline.tiers(playId) }.getOrDefault(emptyList()) }
    var sel by remember { mutableStateOf<String?>(null) }
    BottomSheet(onClose) {
        Label("Download · ${t.title}", Modifier.padding(top = 14.dp)); CosText("Choose a quality", CosType.title(24), Modifier.padding(top = 6.dp, bottom = 8.dp))
        val list = tiers
        when {
            list == null -> CosText("Asking your Home what it can offer…", CosType.body(14, Cos.Muted), Modifier.padding(vertical = 14.dp))
            list.isEmpty() -> CosText("Your Home doesn’t offer a download of this title.", CosType.body(14, Cos.Muted), Modifier.padding(vertical = 14.dp))
            else -> {
                val chosen = sel ?: list.firstOrNull { it.id == offline.defaultTier && it.available }?.id ?: list.firstOrNull { it.available }?.id
                list.forEach { q ->
                    Row(Modifier.fillMaxWidth().heightIn(min = 52.dp).clickable(enabled = q.available, role = Role.RadioButton) { sel = q.id }.padding(vertical = 8.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                        Box(Modifier.size(20.dp).border(1.5.dp, if (chosen == q.id) Cos.Accent else Cos.Muted, RoundedCornerShape(2.dp)).padding(3.dp)) { if (chosen == q.id) Box(Modifier.fillMaxSize().background(Cos.Accent)) }
                        Column(Modifier.weight(1f)) { CosText(q.name, CosType.body(15, if (q.available) Cos.Text else Cos.Muted, FontWeight.SemiBold)); if (q.spec.isNotBlank()) CosText(q.spec, CosType.body(12, Cos.Muted)) }
                        CosText(q.size, CosType.body(12, Cos.Muted, FontWeight.Medium))
                    }
                    HRule()
                }
                CosText("Sizes are estimates until the copy is ready." + if (offline.wifiOnly) " Downloads wait for Wi-Fi." else "", CosType.body(12, Cos.Muted), Modifier.padding(vertical = 12.dp))
                list.firstOrNull { it.id == chosen }?.let { q -> Key("Download · ${q.name}", { onPick(q) }, Modifier.fillMaxWidth(), KeyVariant.Primary, 54.dp, textSize = 15) }
            }
        }
    }
}

@Composable
fun ConnectSheet(t: CinemaTitle, connect: CinemaConnect, onClose: () -> Unit, onPick: (String) -> Unit) {
    connect.Drive()
    BottomSheet(onClose) {
        Label("Helix Connect" + (connect.badge?.let { " · $it" } ?: ""), Modifier.padding(top = 14.dp)); CosText("Play “${t.title}” on", CosType.title(24), Modifier.padding(top = 6.dp, bottom = 8.dp))
        Label("Your televisions", Modifier.padding(top = 6.dp, bottom = 2.dp))
        connect.receivers.forEach { d ->
            Row(Modifier.fillMaxWidth().heightIn(min = 56.dp).clickable(enabled = d.ready, role = Role.Button) { onPick(d.id) }.padding(vertical = 8.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                Glyph(Icons.Outlined.Tv, 22.dp, if (d.ready) Cos.Text else Cos.Dim)
                Column(Modifier.weight(1f)) { CosText(d.name, CosType.body(15, if (d.ready) Cos.Text else Cos.Muted, FontWeight.SemiBold)); CosText(d.status, CosType.body(12, if (d.ready) Cos.Ok else Cos.Muted)) }
            }
            HRule()
        }
        connect.status?.let { CosText(it, CosType.body(13, Cos.Muted), Modifier.padding(vertical = 12.dp)) }
        connect.families.firstOrNull()?.let { f -> CosText("${f.name}: ${f.note}", CosType.body(12, Cos.Muted), Modifier.padding(top = 12.dp)) }
    }
}
