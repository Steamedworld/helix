package app.helix.cinema.phone

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.PlayArrow
import androidx.compose.material.icons.outlined.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.helix.cinema.*
import androidx.compose.ui.semantics.selected

/** Titles with a finished copy on this device: the platform's downloads, else the review fixtures' leases. */
@Composable
internal fun onDeviceIds(s: CinemaSource): Set<String> =
    (LocalOffline.current?.items.orEmpty().filter { it.status == OfflineStatus.Available }.mapNotNull { it.titleId } + s.leases().filter { it.state == LeaseState.Done }.map { it.titleId }).toSet()

private fun whereOf(t: CinemaTitle, s: CinemaSource) = if ("home" in t.sources) "This Home" else s.homes().firstOrNull { it.id in t.sources }?.name ?: "Remote"

@Composable
fun AmbientScreen(wide: Boolean) {
    val s = LocalSource.current; val nav = LocalNav.current; val top = LocalTopInset.current
    val feat = remember(s.version()) { s.continueWatching().filter { s.title(it.titleId) != null }.take(3).ifEmpty { (s.lanes().firstOrNull { it.id != "continue" && it.titleIds.any { id -> s.title(id) != null } } ?: s.lanes().firstOrNull())?.titleIds.orEmpty().filter { s.title(it) != null }.take(1).map { Progress(it, 0f, 0, ThreadState.Saved) } } }
    var idx by remember { mutableIntStateOf(0) }
    if (feat.isEmpty()) { HomeStatePanel(s, nav, top); return }
    val fp = feat[idx.coerceIn(0, feat.lastIndex)]; val ft = s.title(fp.titleId) ?: return
    val onDevice = onDeviceIds(s)
    BoxWithConstraints(Modifier.fillMaxSize()) {
        // Window classes by available width, never by device model: compact < 600, medium 600-899, expanded >= 900.
        val availW = maxWidth
        val expanded = maxWidth >= 900.dp
        val medium = wide && !expanded
        val landscape = maxWidth > maxHeight
        val heroH = when { expanded -> maxHeight * .74f; medium -> maxHeight * .56f; else -> 520.dp }
        val titleSize = when { expanded -> 72; medium -> 60; else -> 44 }
        val gutter = if (wide) 28.dp else 20.dp
        val panel = expanded
        val feats = remember(s.version()) { feat }
        Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState())) {
            Box(Modifier.fillMaxWidth().height(heroH).background(tint(ft.hue))) {
                Stage(ft, Modifier.fillMaxSize(), cardTop = top + 52.dp, cardWidthFraction = if (panel) .34f else if (wide) .8f else 1f, cardAlign = Alignment.CenterHorizontally)
                Box(Modifier.fillMaxSize().background(Brush.verticalGradient(0f to Cos.Bg.copy(alpha = .6f), .2f to Color.Transparent, .3f to Color.Transparent, .62f to Cos.Bg.copy(alpha = .72f), .98f to Cos.Bg)))
                Row(Modifier.fillMaxSize()) { Box(Modifier.weight(.3f).fillMaxHeight(.5f).clickable { idx = (idx + feat.size - 1) % feat.size }); Spacer(Modifier.weight(.4f)); Box(Modifier.weight(.3f).fillMaxHeight(.5f).clickable { idx = (idx + 1) % feat.size }) }
                Row(Modifier.fillMaxWidth().padding(horizontal = gutter).padding(top = top + if (expanded) 64.dp else 10.dp), horizontalArrangement = Arrangement.spacedBy(4.dp)) { feat.indices.forEach { i -> Box(Modifier.weight(1f).height(2.dp).background(if (i <= idx) Cos.Text else Color(0x4DFFFFFF))) } }
                if (expanded) AmbientTopNav(nav, Modifier.align(Alignment.TopStart).padding(top = top + 12.dp, start = gutter))
                if (panel) Column(Modifier.align(Alignment.TopEnd).padding(top = top + 92.dp, end = gutter).width(360.dp).background(Color(0xB3050506)).border(1.dp, Cos.Line).padding(14.dp)) {
                    Label("Continue watching")
                    feats.forEachIndexed { i, pr ->
                        val pt = s.title(pr.titleId) ?: return@forEachIndexed
                        Row(Modifier.fillMaxWidth().padding(top = 12.dp).clickable { idx = i }, horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically) {
                            Box(Modifier.width(116.dp).aspectRatio(16f / 9f).clip(RoundedCornerShape(2.dp)).background(tint(pt.hue)).border(if (i == idx) 1.dp else 0.dp, Cos.Accent, RoundedCornerShape(2.dp))) { ArtImage(pt.art.thumb, Modifier.fillMaxSize(), decodeWidth = 320) }
                            Column(Modifier.weight(1f)) {
                                CosText(pt.title, CosType.body(14, Cos.Text, FontWeight.SemiBold), maxLines = 1)
                                CosText((pr.episode?.let { "S${it.first} E${it.second} · " } ?: "") + "${pr.minutesLeft} min left", CosType.body(12, Cos.Muted), Modifier.padding(top = 2.dp))
                                Box(Modifier.padding(top = 6.dp).fillMaxWidth().height(2.dp).background(Color(0x26FFFFFF))) { Box(Modifier.fillMaxHeight().fillMaxWidth(pr.fraction).background(Cos.Accent)) }
                            }
                        }
                    }
                }
                Column(Modifier.align(Alignment.BottomStart).padding(horizontal = gutter).padding(bottom = if (wide) 28.dp else 18.dp)) {
                    CosText(if (fp.fraction > 0) "CONTINUE WATCHING" else "TONIGHT", CosType.label.copy(fontSize = 11.sp, letterSpacing = 1.4.sp, color = Cos.Accent))
                    CosText(ft.title, CosType.display(titleSize), Modifier.padding(vertical = 10.dp))
                    CosText(facts(ft.yearLabel(), ft.genre, ft.lengthLabel()), CosType.body(if (wide) 15 else 13, Cos.Muted))
                    if (fp.fraction > 0f) Box(Modifier.padding(top = 16.dp).then(if (wide) Modifier.widthIn(max = 420.dp) else Modifier)) { Thread(fp.fraction, fp.state, secondFraction = fp.secondFraction, minutesLeft = fp.minutesLeft) }
                    Row(Modifier.padding(top = 18.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        Key(if (fp.fraction > 0f) "Resume · ${fp.minutesLeft} min left" else "Play", { nav.push(PhoneRoute.Player(ft.id)) }, if (wide) Modifier.width(260.dp) else Modifier.weight(1f), KeyVariant.Primary, 52.dp, icon = { Glyph(Icons.Filled.PlayArrow, 20.dp, Cos.OnAccent) }, textSize = 15)
                        if (wide) Key("Details", { nav.push(PhoneRoute.Detail(ft.id)) }, Modifier.width(120.dp), KeyVariant.Default, 52.dp, textSize = 15)
                        else SquareKey(Icons.Outlined.Info, "Details") { nav.push(PhoneRoute.Detail(ft.id)) }
                        val inList = ft.id in s.watchlist()
                        if (!wide) SquareKey(if (inList) Icons.Outlined.Bookmark else Icons.Outlined.BookmarkBorder, "Watchlist") { s.toggleWatchlist(ft.id) }
                        else SquareKey(if (inList) Icons.Outlined.Bookmark else Icons.Outlined.BookmarkBorder, "Watchlist") { s.toggleWatchlist(ft.id) }
                    }
                }
            }
            s.lanes().filter { !(panel && it.id == "continue") }.forEach { lane ->
                val ids = lane.titleIds
                val land = lane.id == "continue" || lane.id == "programme" || lane.id == "recent"
                val poster = wide && (lane.id == "foryou")
                Column(Modifier.padding(top = 22.dp)) {
                    SectionLabel(lane.label, Modifier.padding(start = if (wide) 8.dp else 0.dp, bottom = 10.dp), count = "%02d".format(ids.size))
                    if (medium && lane.id == "continue") {
                        // Compact two-up arrangement: two landscape cards fill the row.
                        val w = (availW - gutter * 2 - 12.dp) / 2
                        Row(Modifier.padding(horizontal = gutter), horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                            ids.mapNotNull { s.title(it) }.take(2).forEach { t -> LandscapeTile(t, w, s.progress(t.id), t.id in onDevice, { nav.push(PhoneRoute.Detail(t.id)) }) }
                        }
                    } else Row(Modifier.horizontalScroll(rememberScrollState()).padding(horizontal = gutter), horizontalArrangement = Arrangement.spacedBy(if (wide) 14.dp else 10.dp)) {
                        ids.mapNotNull { s.title(it) }.forEach { t ->
                            if (lane.id == "collections") LandscapeTile(t, 200.dp, null, false, { nav.top(PhoneRoute.Library("collections")) }, caption = s.collections().firstOrNull { it.titleIds.firstOrNull() == t.id }?.title)
                            else if (poster) PosterTile(t, s.progress(t.id), t.id in onDevice, { nav.push(PhoneRoute.Detail(t.id)) }, Modifier.width(if (expanded) 170.dp else 150.dp))
                            else LandscapeTile(t, if (land) (if (wide) 240.dp else 190.dp) else 150.dp, s.progress(t.id), t.id in onDevice, { nav.push(PhoneRoute.Detail(t.id)) })
                        }
                    }
                }
            }
            Spacer(Modifier.height(28.dp))
        }
    }
}

/** Loading, unreachable or empty: the Home said so, or has not answered yet. Never demonstration titles. */
@Composable
private fun HomeStatePanel(s: CinemaSource, nav: PhoneNav, top: androidx.compose.ui.unit.Dp) {
    val account = LocalAccount.current
    Column(Modifier.fillMaxSize().padding(top = top + 28.dp).padding(horizontal = 24.dp)) {
        ThreadMark(.55f, Modifier.padding(bottom = 28.dp))
        when (s.homeState()) {
            HomeState.Loading -> { Unavailable("Opening your Home…", "Fetching what you can watch."); Spinner(Modifier.padding(top = 24.dp)) }
            HomeState.Unreachable -> Unavailable("Can’t reach your Home", s.unavailableReason() ?: "Check that it is switched on and that this device is online. Downloaded titles still play.", action = "Try again" to { s.reload() })
            else -> Unavailable("Nothing to watch yet", "Your Home has no titles you can see. Its owner adds libraries, or shares one with you, in Helix Control.", action = "Check again" to { s.reload() })
        }
        Row(Modifier.padding(top = 18.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Key("Downloads", { nav.top(PhoneRoute.Downloads) }, height = 44.dp, textSize = 13)
            if (account != null) Key("Switch member", { account.addMember() }, variant = KeyVariant.Text, height = 44.dp, textSize = 13)
        }
    }
}

/** Ambient-only top navigation for expanded windows: keeps the hero immersive while navigation stays reachable. */
@Composable
private fun AmbientTopNav(nav: PhoneNav, modifier: Modifier) {
    Row(modifier, verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
        ThreadMark(.5f, Modifier.padding(end = 14.dp))
        navTabs().forEach { (key, label, icon, route) ->
            val on = key == "home"
            Row(Modifier.heightIn(min = 44.dp).clickable(role = Role.Tab) { nav.top(route) }.semantics { selected = on }.padding(horizontal = 12.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Glyph(icon, 20.dp, if (on) Cos.Text else Cos.Muted)
                CosText(label, CosType.label.copy(fontSize = 11.sp, letterSpacing = .8.sp, color = if (on) Cos.Text else Cos.Muted, fontWeight = if (on) FontWeight.Bold else FontWeight.SemiBold))
            }
        }
    }
}

@Composable
fun SquareKey(icon: androidx.compose.ui.graphics.vector.ImageVector, desc: String, onClick: () -> Unit) =
    Box(Modifier.size(52.dp).background(Color(0x80050506), RoundedCornerShape(2.dp)).border(1.dp, Cos.Line, RoundedCornerShape(2.dp)).semantics { contentDescription = desc }.clickable(role = Role.Button, onClickLabel = desc, onClick = onClick), contentAlignment = Alignment.Center) {
        Glyph(icon, 22.dp, Cos.Text)
    }


@Composable
fun ScreenTitle(text: String, modifier: Modifier = Modifier, count: String? = null) =
    Row(modifier, verticalAlignment = Alignment.Bottom, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
        CosText(text, CosType.title(34))
        if (count != null) CosText(count, CosType.body(11, Cos.Muted, FontWeight.Medium), Modifier.padding(bottom = 6.dp))
    }

@Composable
private fun SearchField(value: String, onChange: (String) -> Unit) =
    Box(Modifier.fillMaxWidth().height(50.dp).background(Cos.Fill, RoundedCornerShape(2.dp)).border(1.dp, Cos.Line, RoundedCornerShape(2.dp)), contentAlignment = Alignment.CenterStart) {
        Glyph(Icons.Outlined.Search, 20.dp, Cos.Muted, Modifier.padding(start = 14.dp))
        Box(Modifier.padding(start = 44.dp, end = 14.dp)) {
            if (value.isEmpty()) CosText("Title, person, genre, year", CosType.body(16, Cos.Dim, FontWeight.Medium))
            BasicTextField(value, onChange, singleLine = true, textStyle = CosType.body(16, Cos.Text, FontWeight.Medium), cursorBrush = SolidColor(Cos.Accent), modifier = Modifier.fillMaxWidth())
        }
    }

@Composable
fun ExploreScreen(initial: String, wide: Boolean) {
    val s = LocalSource.current; val nav = LocalNav.current
    var q by remember { mutableStateOf(initial) }
    val hits = remember(q, s.version()) { if (q.isBlank()) emptyList() else s.library(LibraryQuery(q = q)) }
    LaunchedEffect(q) { if (q.isNotBlank()) s.ensureLibrary(LibraryQuery(q = q)) }
    LaunchedEffect(Unit) { s.ensureCollections() }
    Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(top = LocalTopInset.current + 14.dp).padding(horizontal = 20.dp).padding(bottom = 28.dp)) {
        ScreenTitle("Explore")
        Spacer(Modifier.height(14.dp)); SearchField(q) { q = it }
        // Wave VIII-Q: when the Home has Helix Intelligence on, discovery (modes, match explanations) replaces the classic list.
        val discovered = IntelDiscoveryResults(q) { nav.push(PhoneRoute.Detail(it)) }
        if (q.isBlank()) IntelShortcuts(nav)
        if (q.isNotBlank() && !discovered) {
            if (hits.isEmpty()) Column(Modifier.padding(vertical = 40.dp)) { CosText("Nothing matches", CosType.title(24)); CosText("Try a director, a year or a genre.", CosType.body(14, Cos.Muted), Modifier.padding(top = 6.dp)) }
            hits.forEach { t ->
                Row(Modifier.fillMaxWidth().heightIn(min = 68.dp).clickable { nav.push(PhoneRoute.Detail(t.id)) }.padding(vertical = 8.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                    Box(Modifier.width(92.dp).aspectRatio(16f / 9f).clip(RoundedCornerShape(2.dp)).background(tint(t.hue))) { ArtImage(t.art.thumb, Modifier.fillMaxSize(), decodeWidth = 320) }
                    Column(Modifier.weight(1f)) { CosText(t.title, CosType.body(15, Cos.Text, FontWeight.SemiBold), maxLines = 1); CosText(facts(t.yearLabel(), t.genre), CosType.body(12, Cos.Muted)) }
                }
                Box(Modifier.fillMaxWidth().height(1.dp).background(Color(0x0FFFFFFF)))
            }
        } else if (q.isBlank()) {
            SectionLabel("Genres", Modifier.padding(top = 24.dp, bottom = 10.dp).offset(x = (-20).dp).padding(start = 0.dp))
            val genres = s.library(LibraryQuery()).filter { it.genre.isNotBlank() }.groupBy { it.genre }.entries.sortedByDescending { it.value.size }
            val cols = if (wide) 3 else 2
            genres.chunked(cols).forEach { row ->
                Row(Modifier.fillMaxWidth().padding(bottom = 8.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    row.forEach { (g, ts) ->
                        Column(Modifier.weight(1f).height(76.dp).background(tint(ts.first().hue, .24f), RoundedCornerShape(3.dp)).border(1.dp, Cos.Line, RoundedCornerShape(3.dp)).clickable { nav.top(PhoneRoute.Library("all")) }.padding(10.dp, 12.dp), verticalArrangement = Arrangement.SpaceBetween) {
                            CosText("%02d".format(ts.size), CosType.body(11, Color(0xB3FFFFFF), FontWeight.Medium)); CosText(g, CosType.body(15, Cos.Text, FontWeight.Medium), maxLines = 1)
                        }
                    }
                    repeat(cols - row.size) { Spacer(Modifier.weight(1f)) }
                }
            }
            SectionLabel("Collections", Modifier.padding(top = 26.dp, bottom = 10.dp).offset(x = (-20).dp))
            s.collections().forEach { c ->
                Row(Modifier.fillMaxWidth().heightIn(min = 72.dp).clickable { nav.top(PhoneRoute.Library("collections")) }.padding(vertical = 8.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                    CollageCells(c, Modifier.size(96.dp, 54.dp), 2)
                    Column(Modifier.weight(1f)) { CosText(c.title, CosType.body(15, Cos.Text, FontWeight.SemiBold)); CosText("${c.type.uppercase()} · ${c.titleIds.size} TITLES", CosType.body(11, Cos.Muted, FontWeight.Medium), Modifier.padding(top = 2.dp)) }
                    Glyph(Icons.Outlined.ChevronRight, 20.dp, Cos.Muted)
                }
                Box(Modifier.fillMaxWidth().height(1.dp).background(Color(0x0FFFFFFF)))
            }
        }
    }
}

@Composable
fun CollageCells(c: CinemaCollection, modifier: Modifier, cols: Int) {
    val s = LocalSource.current
    val n = if (cols == 2) 4 else 4
    Row(modifier.clip(RoundedCornerShape(2.dp))) {
        if (cols == 2) Column(Modifier.weight(1f)) { cell(s, c, 0, Modifier.weight(1f)); Spacer(Modifier.height(1.dp)); cell(s, c, 2, Modifier.weight(1f)) }
        if (cols == 2) { Spacer(Modifier.width(1.dp)); Column(Modifier.weight(1f)) { cell(s, c, 1, Modifier.weight(1f)); Spacer(Modifier.height(1.dp)); cell(s, c, 3, Modifier.weight(1f)) } }
        else for (i in 0 until n) { if (i > 0) Spacer(Modifier.width(1.dp)); cell(s, c, i, Modifier.weight(1f).fillMaxHeight()) }
    }
}
@Composable private fun cell(s: CinemaSource, c: CinemaCollection, i: Int, m: Modifier) {
    val t = s.title(c.titleIds.getOrNull(i) ?: ""); Box(m.fillMaxWidth().background(if (t != null) tint(t.hue) else Cos.Fill)) { if (t != null) ArtImage(t.art.thumb, Modifier.fillMaxSize(), decodeWidth = 240) }
}

@Composable
fun LibraryScreen(tab0: String, wide: Boolean, select: String? = null) {
    val s = LocalSource.current; val nav = LocalNav.current
    var tab by remember(tab0) { mutableStateOf(tab0) }
    var openColl by remember { mutableStateOf<String?>(null) }
    var sel by remember(select) { mutableStateOf(select) }
    // Window classes: docked Inspector from 900dp (expanded), side sheet 600-899dp (medium), full-screen detail below (compact).
    val widthDp = androidx.compose.ui.platform.LocalConfiguration.current.screenWidthDp
    val split = widthDp >= 900
    val sheet = widthDp in 600..899
    androidx.activity.compose.BackHandler(sel != null && !split) { sel = null }
    val tabs = listOf("all" to "All", "films" to "Films", "series" to "Series", "collections" to "Collections", "watchlist" to "Watchlist", "history" to "History")
    val onDevice = onDeviceIds(s)
    LaunchedEffect(tab) { when (tab) { "films" -> s.ensureLibrary(LibraryQuery(kind = LibraryKind.Film)); "series" -> s.ensureLibrary(LibraryQuery(kind = LibraryKind.Series)); "collections" -> s.ensureCollections(); else -> {} } }
    val items = remember(tab, openColl, s.version()) {
        when (tab) {
            "films" -> s.library(LibraryQuery(kind = LibraryKind.Film)); "series" -> s.library(LibraryQuery(kind = LibraryKind.Series))
            "watchlist" -> s.watchlist().mapNotNull { s.title(it) }
            else -> s.library(LibraryQuery())
        }
    }
    Column(Modifier.fillMaxSize().padding(top = LocalTopInset.current)) {
        ScreenTitle(tabs.first { it.first == tab }.second.let { if (tab == "all") "Library" else it }, Modifier.padding(start = 20.dp, end = 20.dp, top = 14.dp), count = "${items.size} TITLES".takeIf { tab != "collections" && tab != "history" })
        Row(Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()).padding(start = 20.dp, end = 20.dp, top = 10.dp).drawBehind { drawRect(Cos.Line, Offset(0f, size.height - 1.dp.toPx()), Size(size.width, 1.dp.toPx())) }, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
            tabs.forEach { (k, l) ->
                val on = k == tab
                Box(Modifier.height(44.dp).clickable(role = Role.Tab) { tab = k; openColl = null }.padding(horizontal = 10.dp).drawBehind { if (on) drawRect(Cos.Accent, Offset(0f, size.height - 2.dp.toPx()), Size(size.width, 2.dp.toPx())) }, contentAlignment = Alignment.Center) {
                    CosText(l, CosType.body(14, if (on) Cos.Text else Cos.Muted, FontWeight.SemiBold))
                }
            }
        }
        Row(Modifier.weight(1f).fillMaxWidth()) {
        Box(Modifier.weight(1f).fillMaxHeight()) {
            when (tab) {
                "collections" -> Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(20.dp, 16.dp, 20.dp, 28.dp)) {
                    s.collections().forEach { c ->
                        Column(Modifier.fillMaxWidth().padding(bottom = 12.dp).background(Cos.Panel, RoundedCornerShape(3.dp)).border(1.dp, Cos.Line, RoundedCornerShape(3.dp)).clip(RoundedCornerShape(3.dp)).clickable { openColl = c.id }) {
                            CollageCells(c, Modifier.fillMaxWidth().height(84.dp), 4)
                            Column(Modifier.padding(14.dp, 11.dp)) { CosText(c.title, CosType.body(16, Cos.Text, FontWeight.SemiBold)); CosText("${c.type.uppercase()} · ${c.scope.uppercase()} · ${c.titleIds.size} TITLES", CosType.body(11, Cos.Muted, FontWeight.Medium), Modifier.padding(top = 3.dp)) }
                        }
                    }
                }
                "history" -> Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(20.dp, 6.dp, 20.dp, 28.dp)) {
                    s.history().forEach { h -> s.title(h.titleId)?.let { t ->
                        val p = s.progress(t.id)
                        Row(Modifier.fillMaxWidth().heightIn(min = 72.dp).clickable { nav.push(PhoneRoute.Detail(t.id)) }.padding(vertical = 8.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                            Box(Modifier.width(96.dp).aspectRatio(16f / 9f).clip(RoundedCornerShape(2.dp)).background(tint(t.hue))) { ArtImage(t.art.thumb, Modifier.fillMaxSize(), decodeWidth = 320) }
                            Column(Modifier.weight(1f)) {
                                CosText(t.title, CosType.body(15, Cos.Text, FontWeight.SemiBold), maxLines = 1)
                                Thread(p?.fraction ?: 1f, p?.state ?: ThreadState.Watched, Modifier.padding(top = 8.dp), showWords = false)
                                CosText((h.episodeLabel?.let { "$it · " } ?: "") + (if (p?.state == ThreadState.Watched) "Watched · " else "") + h.whenLabel, CosType.body(11, Cos.Muted, FontWeight.Medium), Modifier.padding(top = 6.dp))
                            }
                        }
                        Box(Modifier.fillMaxWidth().height(1.dp).background(Color(0x0FFFFFFF)))
                    } }
                }
                else -> if (items.isEmpty()) Column(Modifier.padding(20.dp, 40.dp)) {
                    CosText(if (tab == "watchlist") "Nothing saved yet" else "Nothing here", CosType.title(26)); CosText("Bookmark a title and it waits here.", CosType.body(14, Cos.Muted), Modifier.padding(top = 8.dp))
                } else {
                    val cols = if (split) 4 else if (wide) 5 else 3
                    LazyVerticalGrid(GridCells.Fixed(cols), Modifier.fillMaxSize(), contentPadding = PaddingValues(20.dp, 16.dp, 20.dp, 28.dp), horizontalArrangement = Arrangement.spacedBy(10.dp), verticalArrangement = Arrangement.spacedBy(16.dp)) {
                        items(items, key = { it.id }) { t -> PosterTile(t, s.progress(t.id), t.id in onDevice, { if (split || sheet) sel = t.id else nav.push(PhoneRoute.Detail(t.id)) }) }
                    }
                }
            }
            openColl?.let { id -> s.collections().firstOrNull { it.id == id }?.let { c ->
                Column(Modifier.fillMaxSize().background(Cos.Bg).verticalScroll(rememberScrollState()).padding(20.dp, 16.dp, 20.dp, 28.dp)) {
                    Row(Modifier.height(44.dp).background(Cos.Fill, RoundedCornerShape(2.dp)).border(1.dp, Cos.Line, RoundedCornerShape(2.dp)).clickable { openColl = null }.padding(start = 8.dp, end = 12.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) { Glyph(Icons.Outlined.ChevronLeft, 20.dp); CosText("Collections", CosType.body(13, Cos.Text, FontWeight.SemiBold)) }
                    CosText(c.title, CosType.title(28), Modifier.padding(top = 14.dp)); CosText(c.rule, CosType.body(13, Cos.Muted), Modifier.padding(top = 4.dp, bottom = 14.dp))
                    c.titleIds.mapNotNull { s.title(it) }.chunked(3).forEach { row -> Row(Modifier.padding(bottom = 16.dp), horizontalArrangement = Arrangement.spacedBy(10.dp)) { row.forEach { t -> PosterTile(t, s.progress(t.id), t.id in onDevice, { nav.push(PhoneRoute.Detail(t.id)) }, Modifier.weight(1f)) }; repeat(3 - row.size) { Spacer(Modifier.weight(1f)) } } }
                }
            } }
            if (sheet && sel != null && tab != "collections" && tab != "history") Row(Modifier.fillMaxSize()) {
                Box(Modifier.weight(1f).fillMaxHeight().background(Color(0x99050506)).clickable { sel = null })
                LibraryInspector(s.title(sel!!), onDevice, onClose = { sel = null })
            }
        }
        if (split && tab != "collections" && tab != "history") LibraryInspector(sel?.let { s.title(it) } ?: items.firstOrNull(), onDevice)
        }
    }
}

/**
 * Inspector (372dp): docked at 900dp and wider, a side sheet at 600-899dp. For a series it carries the episode list with
 * watched and in-progress states, the resume action and where the title streams from.
 */
@Composable
private fun LibraryInspector(t: CinemaTitle?, onDevice: Set<String>, onClose: (() -> Unit)? = null) {
    val s = LocalSource.current; val nav = LocalNav.current
    if (t == null) return
    val p = s.progress(t.id)
    val series = t.kind == TitleKind.Series
    val inList = t.id in s.watchlist()
    // Season selection only exists for multi-season series; it opens on the season being watched.
    var season by remember(t.id) { mutableIntStateOf(((p?.episode?.first ?: 1) - 1).coerceIn(0, maxOf(0, t.seasons.size - 1))) }
    Column(Modifier.width(372.dp).fillMaxHeight().background(Cos.Inspector).drawBehind { drawRect(Cos.Line, Offset.Zero, Size(1.dp.toPx(), size.height)) }.verticalScroll(rememberScrollState())) {
        Box(Modifier.fillMaxWidth().aspectRatio(16f / 9f).background(tint(t.hue))) {
            ArtImage(t.art.thumb, Modifier.fillMaxSize(), decodeWidth = 800)
            Box(Modifier.fillMaxSize().background(Brush.verticalGradient(0f to Color.Transparent, .55f to Color.Transparent, 1f to Cos.Inspector)))
            if (onClose != null) Box(Modifier.align(Alignment.TopEnd).padding(8.dp).size(44.dp).background(Color(0x99050506), RoundedCornerShape(2.dp)).clickable(role = Role.Button, onClickLabel = "Close inspector", onClick = onClose), contentAlignment = Alignment.Center) { Glyph(Icons.Outlined.Close, 20.dp) }
        }
        Column(Modifier.padding(horizontal = 20.dp).padding(bottom = 24.dp)) {
            CosText((if (series) "SERIES" else "FILM") + " · " + t.genre.uppercase(), CosType.label.copy(fontSize = 10.sp, letterSpacing = 1.4.sp, color = Cos.Accent))
            CosText(t.title, CosType.title(30), Modifier.padding(top = 6.dp, bottom = 6.dp))
            CosText(facts(t.yearLabel(), if (series && t.seasons.isNotEmpty()) "${t.seasons.size} season${if (t.seasons.size == 1) "" else "s"}" else null, t.lengthLabel(), t.quality), CosType.body(13, Cos.Muted))
            if (p != null && p.fraction > 0f && p.state != ThreadState.Watched) Thread(p.fraction, p.state, Modifier.padding(top = 14.dp), secondFraction = p.secondFraction, minutesLeft = p.minutesLeft)
            Row(Modifier.padding(top = 16.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                val label = if (p != null && p.fraction in .001f..0.999f) "Resume" + (p.episode?.let { " · S${it.first} E${it.second}" } ?: "") + " · ${p.minutesLeft} min left" else "Play"
                Key(label, { nav.push(PhoneRoute.Player(t.id)) }, Modifier.weight(1f), KeyVariant.Primary, 48.dp, icon = { Glyph(Icons.Filled.PlayArrow, 18.dp, Cos.OnAccent) }, textSize = 14)
                SmallKey(if (inList) Icons.Outlined.Bookmark else Icons.Outlined.BookmarkBorder, "Watchlist") { s.toggleWatchlist(t.id) }
            }
            Key("Details", { nav.push(PhoneRoute.Detail(t.id)) }, Modifier.fillMaxWidth().padding(top = 8.dp), height = 44.dp)
            CosText(t.synopsis, CosType.body(14), Modifier.padding(top = 16.dp))
            if (series) {
                Row(Modifier.fillMaxWidth().padding(top = 20.dp, bottom = 6.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    Box(Modifier.weight(1f)) { Label("Episodes") }
                    if (t.seasons.size > 1) t.seasons.indices.forEach { i ->
                        val on = i == season
                        Box(Modifier.height(36.dp).widthIn(min = 44.dp).background(if (on) Cos.Accent else Color.Transparent, RoundedCornerShape(2.dp)).border(1.dp, if (on) Cos.Accent else Cos.Line, RoundedCornerShape(2.dp))
                            .semantics { selected = on; contentDescription = "Season ${i + 1}" }.clickable(role = Role.Tab) { season = i }.padding(horizontal = 10.dp), contentAlignment = Alignment.Center) {
                            CosText("S${i + 1}", CosType.label.copy(fontSize = 10.sp, color = if (on) Cos.OnAccent else Cos.Muted))
                        }
                    }
                }
                HRule()
                t.seasons.getOrNull(season)?.forEach { e ->
                    val cur = p?.episode == (e.season to e.number)
                    val watched = p?.episode?.let { ep -> e.season < ep.first || (e.season == ep.first && e.number < ep.second) } == true
                    Row(Modifier.fillMaxWidth().heightIn(min = 44.dp).clickable { nav.push(PhoneRoute.Player(t.id)) }, verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                        CosText("%02d".format(e.number), CosType.mono.copy(color = Cos.Muted))
                        CosText(e.title, CosType.body(13, if (cur) Cos.Text else if (watched) Cos.Muted else Cos.Text, if (cur) FontWeight.SemiBold else FontWeight.Normal), Modifier.weight(1f), maxLines = 1)
                        CosText(if (watched) "Watched" else if (cur) "${p?.minutesLeft} min left" else "${e.runtimeMin} min", CosType.body(11, if (cur) Cos.Accent else Cos.Muted, FontWeight.Medium))
                    }
                    HRule()
                }
            }
            Label("Editions and sources", Modifier.padding(top = 20.dp, bottom = 6.dp)); HRule()
            val ed = t.editions.firstOrNull()
            Row(Modifier.fillMaxWidth().padding(vertical = 10.dp), horizontalArrangement = Arrangement.SpaceBetween) {
                CosText(ed?.name ?: "Only edition", CosType.body(13, Cos.Text, FontWeight.SemiBold)); CosText(ed?.spec ?: t.quality, CosType.body(11, Cos.Muted, FontWeight.Medium))
            }
            HRule()
            Row(Modifier.fillMaxWidth().padding(vertical = 10.dp), horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                Box(Modifier.size(8.dp).background(if (t.id in onDevice) Cos.Ok else Cos.Remote, androidx.compose.foundation.shape.CircleShape))
                CosText(if (t.id in onDevice) "On this device" else if ("home" in t.sources) "This Home" else s.homes().firstOrNull { it.id in t.sources }?.name ?: "A Trusted Home", CosType.body(13, Cos.Text), Modifier.weight(1f))
                CosText(if ("home" in t.sources || t.id in onDevice) "Can play" else "Streams · no downloads", CosType.body(11, Cos.Muted, FontWeight.Medium))
            }
        }
    }
}
