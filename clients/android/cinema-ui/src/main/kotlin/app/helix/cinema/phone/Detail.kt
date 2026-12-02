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

data class Tier(val key: String, val name: String, val spec: String, val size: String)
val TIERS = listOf(
    Tier("original", "Original", "4K HDR · exactly as stored", "≈ 38 GB"),
    Tier("high", "High", "Up to 1080p · prepared on your Home first", "≈ 5.6 GB"),
    Tier("balanced", "Balanced", "Up to 720p · prepared on your Home first", "≈ 2.4 GB"),
    Tier("saver", "Storage saver", "Up to 480p · prepared on your Home first", "≈ 900 MB"),
)

@Composable fun HRule(modifier: Modifier = Modifier) = Box(modifier.fillMaxWidth().height(1.dp).background(Color(0x0FFFFFFF)))

@Composable
fun BackKey(modifier: Modifier = Modifier, size: Int = 44) {
    val nav = LocalNav.current
    Box(modifier.size(size.dp).background(Color(0x99050506), RoundedCornerShape(2.dp)).border(1.dp, Cos.Line, RoundedCornerShape(2.dp)).semantics { contentDescription = "Back" }.clickable(role = Role.Button) { nav.back() }, contentAlignment = Alignment.Center) { Glyph(Icons.Outlined.ChevronLeft, 20.dp) }
}

@Composable
fun DetailScreen(r: PhoneRoute.Detail, wide: Boolean) {
    val s = LocalSource.current; val nav = LocalNav.current; val top = LocalTopInset.current
    val t = s.title(r.id) ?: return
    val p = s.progress(t.id)
    var sheet by remember(r) { mutableStateOf(r.sheet) }
    var season by remember { mutableIntStateOf(0) }
    val dl = nav.dl[t.id]
    val onPhone = s.leases().any { it.titleId == t.id && it.state == LeaseState.Done }
    val inList = t.id in s.watchlist()
    val homes = s.homes()
    val remote = "home" !in t.sources
    val homeReachable = homes.firstOrNull { it.id in t.sources }?.reachable != false && nav.online
    val canPlay = homeReachable || onPhone
    val series = t.kind == TitleKind.Series
    val heroH = if (wide) 420.dp else 330.dp
    val dlSvc = LocalCinemaServices.current
    // Simulated download progress: advances while not paused; labelled as simulated in the card.
    LaunchedEffect(dl?.paused, dl?.tier) { while (dl != null && !dl.paused && (nav.dl[t.id]?.pct ?: 100) < 100) { val step = dlSvc.downloadStep(); nav.dl[t.id]?.let { nav.dl[t.id] = it.copy(pct = minOf(100, it.pct + step)) } } }
    val split = wide && androidx.compose.ui.platform.LocalConfiguration.current.screenWidthDp >= 840
    val head: @Composable ColumnScope.() -> Unit = {
                CosText((if (series) "SERIES" else "FILM") + " · " + t.genre.uppercase(), CosType.label.copy(fontSize = 10.sp, letterSpacing = 1.4.sp, color = Cos.Accent))
                CosText(t.title, CosType.display(if (wide) 52 else 40), Modifier.padding(top = 8.dp, bottom = 10.dp))
                Row(horizontalArrangement = Arrangement.spacedBy(10.dp), verticalAlignment = Alignment.CenterVertically) {
                    CosText("${t.year}", CosType.body(13, Cos.Muted))
                    CosText(if (series) "${t.seasons.sumOf { it.size }} episodes" else runLabel(t.runtimeMin), CosType.body(13, Cos.Muted))
                    Box(Modifier.border(1.dp, Cos.Line, RoundedCornerShape(2.dp)).padding(horizontal = 5.dp, vertical = 1.dp)) { CosText(t.quality, CosType.mono.copy(fontSize = 10.sp, color = Cos.Text, fontWeight = FontWeight.Medium)) }
                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(5.dp)) {
                        Box(Modifier.size(6.dp).background(if (remote) Cos.Remote else Cos.Ok, CircleShape)); CosText(if (remote) homes.firstOrNull { it.id in t.sources }?.name ?: "Remote" else "This Home", CosType.body(13, Cos.Muted))
                    }
                }
                if (p != null && p.fraction > 0f && p.state != ThreadState.Watched) Thread(p.fraction, p.state, Modifier.padding(top = 16.dp), secondFraction = p.secondFraction, minutesLeft = p.minutesLeft,
                    words = p.episode?.let { "S${it.first} E${it.second} · ${p.minutesLeft} min left" } ?: if (p.state == ThreadState.Saved) null else null)
                val label = when { !canPlay -> "Can’t reach this Home"; p != null && p.fraction in .001f..0.999f -> "Resume" + (p.episode?.let { " · S${it.first} E${it.second}" } ?: "") + " · ${p.minutesLeft} min left"; else -> "Play" }
                Key(label, { nav.push(PhoneRoute.Player(t.id)) }, Modifier.fillMaxWidth().padding(top = 16.dp), KeyVariant.Primary, 54.dp, enabled = canPlay, icon = { Glyph(Icons.Filled.PlayArrow, 20.dp, Cos.OnAccent) }, textSize = 16)
                Row(Modifier.padding(top = 8.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    ActionKey(if (inList) Icons.Outlined.Bookmark else Icons.Outlined.BookmarkBorder, "Watchlist", Modifier.weight(1f), on = inList) { s.toggleWatchlist(t.id) }
                    ActionKey(if (onPhone || (dl?.pct ?: 0) >= 100) Icons.Outlined.CheckBox else Icons.Outlined.FileDownload, if (onPhone || (dl?.pct ?: 0) >= 100) "On this phone" else "Download", Modifier.weight(1f), on = onPhone) { if (dl == null && !onPhone) sheet = "quality" }
                    ActionKey(Icons.Outlined.Cast, "Play on TV", Modifier.weight(1f)) { sheet = "connect" }
                }
                if (dl != null && !onPhone) DownloadCard(t, dl, nav)
                if (!canPlay) CosText("Your Home can’t be reached. Downloaded titles still play.", CosType.body(13, Cos.Attn), Modifier.padding(top = 12.dp))
    }
    val body: @Composable ColumnScope.() -> Unit = {
                CosText(t.synopsis, CosType.body(15), Modifier.padding(top = 18.dp))
                CosText("${t.director} · ${t.country}".let { if (t.director.startsWith("Created") || t.director.startsWith("Directed")) it else (if (series) "Created by " else "Directed by ") + it }, CosType.body(13, Cos.Muted), Modifier.padding(top = 8.dp))
                if (series) {
                    Row(Modifier.fillMaxWidth().padding(top = 24.dp, bottom = 6.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                        Box(Modifier.weight(1f)) { Label("Episodes") }
                        t.seasons.indices.forEach { i ->
                            val on = i == season
                            Box(Modifier.height(32.dp).background(if (on) Cos.Accent else Color.Transparent, RoundedCornerShape(2.dp)).border(1.dp, if (on) Cos.Accent else Cos.Line, RoundedCornerShape(2.dp)).clickable { season = i }.padding(horizontal = 10.dp), contentAlignment = Alignment.Center) { CosText("S${i + 1}", CosType.label.copy(fontSize = 10.sp, color = if (on) Cos.OnAccent else Cos.Muted)) }
                        }
                    }
                    t.seasons.getOrNull(season)?.forEach { e ->
                        val cur = p?.episode == (e.season to e.number); val watched = p?.episode?.let { ep -> e.season < ep.first || (e.season == ep.first && e.number < ep.second) } == true
                        Row(Modifier.fillMaxWidth().heightIn(min = 72.dp).clickable(enabled = canPlay) { nav.push(PhoneRoute.Player(t.id)) }.padding(vertical = 8.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                            Box(Modifier.width(104.dp).aspectRatio(16f / 9f).then(if (cur) Modifier.border(2.dp, Cos.Text, RoundedCornerShape(2.dp)).padding(2.dp) else Modifier).clip(RoundedCornerShape(2.dp)).background(tint(t.hue, .2f))) {
                                ArtImage(t.art.thumb, Modifier.fillMaxSize(), decodeWidth = 320)
                                Box(Modifier.align(Alignment.BottomStart).fillMaxWidth().height(3.dp).background(Color(0x99000000))) { Box(Modifier.fillMaxHeight().fillMaxWidth(if (watched) 1f else if (cur) (p?.fraction ?: 0f) else 0f).background(if (watched) Cos.Muted else Cos.Accent)) }
                            }
                            Column(Modifier.weight(1f)) {
                                CosText("%02d · %s".format(e.number, e.title), CosType.body(14, Cos.Text, FontWeight.SemiBold), maxLines = 1)
                                CosText(if (watched) "Watched" else if (cur) "${p?.minutesLeft} min left" else "${e.runtimeMin} min", CosType.body(11, Cos.Muted, FontWeight.Medium), Modifier.padding(top = 3.dp))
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
                        Row(Modifier.weight(1f)) { CosText(h?.name ?: "This Home", CosType.body(14, Cos.Text, FontWeight.SemiBold)); CosText(" · ${ed.name}", CosType.body(14)) }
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
        if (sheet == "connect") ConnectSheet(t, onClose = { sheet = null }) { nav.push(PhoneRoute.Remote(t.id)); sheet = null }
        if (sheet == "quality") QualitySheet(t, onClose = { sheet = null }) { tier -> nav.dl[t.id] = DlSim(tier.key, 3, size = tier.size); sheet = null }
    }
}

@Composable
private fun ActionKey(icon: androidx.compose.ui.graphics.vector.ImageVector, label: String, modifier: Modifier, on: Boolean = false, onClick: () -> Unit) =
    Column(modifier.height(60.dp).background(Cos.Fill, RoundedCornerShape(2.dp)).border(1.dp, if (on) Cos.Accent else Cos.Line, RoundedCornerShape(2.dp)).clickable(role = Role.Button, onClick = onClick), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(4.dp, Alignment.CenterVertically)) {
        Glyph(icon, 20.dp, if (on) Cos.Accent else Cos.Text); CosText(label, CosType.body(11, if (on) Cos.Accent else Cos.Text, FontWeight.SemiBold))
    }

@Composable
private fun DownloadCard(t: CinemaTitle, d: DlSim, nav: PhoneNav) {
    val done = d.pct >= 100
    Column(Modifier.fillMaxWidth().padding(top = 12.dp).background(Cos.Panel, RoundedCornerShape(3.dp)).border(1.dp, Cos.Line, RoundedCornerShape(3.dp)).padding(14.dp)) {
        Row(verticalAlignment = Alignment.Bottom) {
            CosText(if (done) "On this phone" else if (d.paused) "Paused" else "Downloading", CosType.body(14, Cos.Text, FontWeight.SemiBold), Modifier.weight(1f))
            CosText("${d.pct}% · ${TIERS.first { it.key == d.tier }.name} · ${d.size}", CosType.body(11, Cos.Muted, FontWeight.Medium))
        }
        Box(Modifier.fillMaxWidth().padding(top = 10.dp).height(4.dp).background(Color(0x1AFFFFFF))) { Box(Modifier.fillMaxHeight().fillMaxWidth(d.pct / 100f).background(Cos.Accent)) }
        CosText("Simulated transfer for design review. Nothing is being downloaded.", CosType.body(12, Cos.Muted), Modifier.padding(top = 8.dp))
        Row(Modifier.padding(top = 10.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            if (!done) Key(if (d.paused) "Resume" else "Pause", { nav.dl[t.id] = d.copy(paused = !d.paused) }, Modifier.weight(1f), height = 44.dp, textSize = 13)
            Key("Cancel", { nav.dl.remove(t.id) }, Modifier.weight(1f), height = 44.dp, textSize = 13)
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
private fun QualitySheet(t: CinemaTitle, onClose: () -> Unit, onPick: (Tier) -> Unit) {
    var sel by remember { mutableStateOf("balanced") }
    BottomSheet(onClose) {
        Label("Download · ${t.title}", Modifier.padding(top = 14.dp)); CosText("Choose a quality", CosType.title(24), Modifier.padding(top = 6.dp, bottom = 8.dp))
        TIERS.forEach { q ->
            Row(Modifier.fillMaxWidth().heightIn(min = 52.dp).clickable(role = Role.RadioButton) { sel = q.key }.padding(vertical = 8.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                Box(Modifier.size(20.dp).border(1.5.dp, if (sel == q.key) Cos.Accent else Cos.Muted, RoundedCornerShape(2.dp)).padding(3.dp)) { if (sel == q.key) Box(Modifier.fillMaxSize().background(Cos.Accent)) }
                Column(Modifier.weight(1f)) { CosText(q.name, CosType.body(15, Cos.Text, FontWeight.SemiBold)); CosText(q.spec, CosType.body(12, Cos.Muted)) }
                CosText(q.size, CosType.body(12, Cos.Muted, FontWeight.Medium))
            }
            HRule()
        }
        CosText("Sizes are upper estimates. The exact size is known once the copy is ready. Downloads wait for Wi-Fi.", CosType.body(12, Cos.Muted), Modifier.padding(vertical = 12.dp))
        val q = TIERS.first { it.key == sel }
        Key("Download · ${q.name}", { onPick(q) }, Modifier.fillMaxWidth(), KeyVariant.Primary, 54.dp, textSize = 15)
    }
}

@Composable
fun ConnectSheet(t: CinemaTitle, onClose: () -> Unit, onPick: () -> Unit) {
    val s = LocalSource.current
    BottomSheet(onClose) {
        Label("Helix Connect", Modifier.padding(top = 14.dp)); CosText("Play “${t.title}” on", CosType.title(24), Modifier.padding(top = 6.dp, bottom = 8.dp))
        Label("Your televisions", Modifier.padding(top = 6.dp, bottom = 2.dp))
        s.devices().filter { it.receiver != null }.forEach { d ->
            val ready = d.receiver == "ready"
            Row(Modifier.fillMaxWidth().heightIn(min = 56.dp).clickable(enabled = ready, role = Role.Button, onClick = onPick).padding(vertical = 8.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                Glyph(Icons.Outlined.Tv, 22.dp, if (ready) Cos.Text else Cos.Dim)
                Column(Modifier.weight(1f)) { CosText(d.name, CosType.body(15, if (ready) Cos.Text else Cos.Muted, FontWeight.SemiBold)); CosText(when (d.receiver) { "ready" -> "Ready · this Home"; "off" -> "Receiver switched off"; else -> "Can’t be reached" }, CosType.body(12, if (ready) Cos.Ok else Cos.Muted)) }
            }
            HRule()
        }
        CosText("Casting to Google Cast devices is not available yet.", CosType.body(12, Cos.Muted), Modifier.padding(top = 12.dp))
    }
}
