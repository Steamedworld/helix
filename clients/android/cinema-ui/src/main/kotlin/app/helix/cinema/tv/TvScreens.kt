@file:OptIn(androidx.compose.ui.ExperimentalComposeUiApi::class, androidx.compose.foundation.ExperimentalFoundationApi::class)
package app.helix.cinema.tv

import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.focusGroup
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.ExperimentalComposeUiApi
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.focusProperties
import androidx.compose.ui.focus.focusRestorer
import androidx.compose.ui.focus.focusProperties
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.input.key.*
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.helix.cinema.*
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

private val NAV = listOf("Search" to TvRoute.Search, "Home" to TvRoute.Home, "Explore" to TvRoute.Explore, "Library" to TvRoute.Library(), "Collections" to TvRoute.Collections, "Settings" to TvRoute.Settings)
private fun navKey(r: TvRoute) = when (r) { is TvRoute.Search -> "Search"; is TvRoute.Home -> "Home"; is TvRoute.Explore -> "Explore"; is TvRoute.Library -> "Library"; is TvRoute.Collections -> "Collections"; is TvRoute.Settings -> "Settings"; else -> "" }

@Composable
private fun Scrim(left: Float = .92f) = Box(Modifier.fillMaxSize().background(Brush.horizontalGradient(0f to Cos.Bg.copy(alpha = left), .55f to Cos.Bg.copy(alpha = .55f), 1f to Color.Transparent)).background(Brush.verticalGradient(0f to Color(0x99050506), .25f to Color.Transparent, .5f to Color.Transparent, 1f to Cos.Bg.copy(alpha = .9f))))

@Composable
private fun TvTopNav() {
    val nav = LocalTvNav.current; val cur = navKey(nav.current)
    Row(Modifier.padding(start = 96.dp, end = 96.dp, top = 44.dp).fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(14.dp)) {
        Box(Modifier.padding(end = 22.dp)) { ThreadMark(1.15f) }
        NAV.forEach { (l, r) ->
            val on = l == cur
            var f by remember { mutableStateOf(false) }
            Box(Modifier.height(64.dp).tvFocusable({ nav.top(r) }, { f = it }, role = androidx.compose.ui.semantics.Role.Tab)
                .then(if (on) Modifier.drawBehind { drawRect(Color(0x14FFFFFF)); drawRect(Cos.Accent, Offset(0f, size.height - 4.dp.toPx()), Size(size.width, 4.dp.toPx())) } else Modifier).padding(horizontal = 28.dp), contentAlignment = Alignment.Center) {
                CosText(l, tvText(26, FontWeight.SemiBold, if (on || f) Cos.Text else Cos.Muted), maxLines = 1)
            }
        }
        Spacer(Modifier.weight(1f))
        // Who is watching and the local time, from the signed-in member and this television's clock.
        val src = LocalTvSource.current
        val who = (LocalAccount.current?.entry as? EntryState.Ready)?.member?.name ?: src.members().firstOrNull { it.me }?.name
        val now by produceState(java.text.DateFormat.getTimeInstance(java.text.DateFormat.SHORT).format(java.util.Date())) {
            while (true) { kotlinx.coroutines.delay(15_000); value = java.text.DateFormat.getTimeInstance(java.text.DateFormat.SHORT).format(java.util.Date()) }
        }
        CosText(listOfNotNull(who?.uppercase(), now).joinToString(" · "), tvLabel(22).copy(letterSpacing = (0.08f * 22).sp), maxLines = 1)
    }
}

@Composable
private fun HintBar(text: String = "◀ ▶ ▲ ▼ MOVE · OK SELECT · BACK") =
    Box(Modifier.fillMaxSize(), contentAlignment = Alignment.BottomEnd) { CosText(text, tvLabel(18, Cos.Dim).copy(letterSpacing = 1.5.sp), Modifier.padding(end = 96.dp, bottom = 28.dp)) }

// ───────────── entry ─────────────

@Composable
fun TvLaunch() {
    val nav = LocalTvNav.current
    val svc = LocalCinemaServices.current
    val account = LocalAccount.current
    // With an account the launch screen only waits for the saved session; the account moves on from it.
    if (account == null) LaunchedEffect(Unit) { svc.launchDwell(); if (nav.current is TvRoute.Launch) nav.top(TvRoute.Pair) }
    Column(Modifier.fillMaxSize().background(Cos.Bg), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(44.dp, Alignment.CenterVertically)) {
        ThreadMark(3f); Wordmark(40)
        Box(Modifier.width(320.dp).height(2.dp).background(Color(0x33FFFFFF))) { Box(Modifier.fillMaxHeight().fillMaxWidth(.6f).background(Cos.Accent)) }
    }
}

/** Choose the Home this television plays from. Uses the system keyboard of the television. */
@Composable
fun TvConnectHome() {
    val account = LocalAccount.current
    var addr by remember { mutableStateOf("") }
    val busy = account?.busy == true
    Column(Modifier.fillMaxSize().padding(horizontal = 140.dp, vertical = 120.dp)) {
        CosText("CONNECT THIS TELEVISION", tvLabel(22, Cos.Accent).copy(letterSpacing = (0.14f * 22).sp))
        CosText("Find your Home", tvDisplay(96), Modifier.padding(top = 24.dp))
        CosText("Type the address your Home’s owner gave you. This television then signs in with a code you approve on your phone or computer.", tvText(30, color = Cos.Muted), Modifier.padding(top = 32.dp).widthIn(max = 1100.dp))
        var f by remember { mutableStateOf(false) }
        Box(Modifier.padding(top = 56.dp).width(1100.dp).height(104.dp).background(Cos.Fill, RoundedCornerShape(4.dp)).border(if (f) 4.dp else 2.dp, if (f) Cos.Text else Cos.Line, RoundedCornerShape(4.dp)).padding(horizontal = 32.dp), contentAlignment = Alignment.CenterStart) {
            if (addr.isEmpty()) CosText("https://home.example", tvText(40, color = Cos.Dim))
            androidx.compose.foundation.text.BasicTextField(addr, { addr = it; account?.clearError() }, singleLine = true, textStyle = tvText(40, FontWeight.Medium),
                cursorBrush = androidx.compose.ui.graphics.SolidColor(Cos.Accent),
                keyboardOptions = androidx.compose.foundation.text.KeyboardOptions(keyboardType = androidx.compose.ui.text.input.KeyboardType.Uri, autoCorrectEnabled = false, imeAction = androidx.compose.ui.text.input.ImeAction.Go),
                keyboardActions = androidx.compose.foundation.text.KeyboardActions(onGo = { if (addr.isNotBlank()) account?.connect(addr.trim()) }),
                modifier = Modifier.fillMaxWidth().initialFocus().onFocusChangedCompat { f = it })
        }
        account?.error?.let { CosText(it, tvText(28, color = Cos.Bad), Modifier.padding(top = 20.dp).widthIn(max = 1100.dp)) }
        Row(Modifier.padding(top = 40.dp).focusGroup(), horizontalArrangement = Arrangement.spacedBy(20.dp)) {
            TvButton(if (busy) "Connecting…" else "Connect", { if (!busy && addr.isNotBlank()) account?.connect(addr.trim()) }, kind = TvKeyKind.Primary)
        }
        account?.note("connect")?.let { CosText(it, tvText(20, color = Cos.Dim), Modifier.padding(top = 40.dp)) }
    }
}
@Composable private fun Modifier.onFocusChangedCompat(f: (Boolean) -> Unit) = this.then(Modifier.onFocusChanged { f(it.isFocused) })

private fun spacedCode(code: String) = if (code.length == 6) code.take(3) + "·" + code.drop(3) else code
private fun clockLeft(ms: Long): String { val s = (ms / 1000).coerceAtLeast(0); return "%d:%02d".format(s / 60, s % 60) }

@Composable
fun TvPairing() {
    val nav = LocalTvNav.current
    val account = LocalAccount.current
    val pairing = account?.pairing
    // A code is asked for as soon as the screen shows, and again when the viewer wants a new one; leaving cancels it.
    if (account != null) DisposableEffect(Unit) { if (account.pairing !is PairingState.Showing && account.pairing !is PairingState.Starting) account.startPairing(); onDispose { account.cancelPairing() } }
    var now by remember { mutableLongStateOf(System.currentTimeMillis()) }
    LaunchedEffect(pairing) { while (pairing is PairingState.Showing) { now = System.currentTimeMillis(); delay(1000) } }
    val code: String; val caption: String; val fraction: Float
    when (pairing) {
        is PairingState.Showing -> { code = spacedCode(pairing.code); val left = pairing.expiresAtMs - now; caption = "CODE EXPIRES IN " + clockLeft(left); fraction = (left / 600_000f).coerceIn(0f, 1f) }
        is PairingState.Ended -> { code = "———"; caption = pairing.message.uppercase(); fraction = 0f }
        else -> { code = "···"; caption = if (account == null) "" else "ASKING YOUR HOME FOR A CODE"; fraction = 0f }
    }
    Row(Modifier.fillMaxSize().padding(horizontal = 140.dp, vertical = 120.dp), horizontalArrangement = Arrangement.spacedBy(120.dp), verticalAlignment = Alignment.CenterVertically) {
        Column(Modifier.weight(1f)) {
            CosText("CONNECT THIS TELEVISION", tvLabel(22, Cos.Accent).copy(letterSpacing = (0.14f * 22).sp))
            CosText("Enter this code on your phone or computer", tvDisplay(96), Modifier.padding(top = 24.dp))
            CosText("Open Helix, go to Settings, choose “Pair a television” and type the code. This television then signs in as you, with its own sign-in.", tvText(30, color = Cos.Muted), Modifier.padding(top = 32.dp).widthIn(max = 760.dp))
            Row(Modifier.padding(top = 56.dp).focusGroup(), horizontalArrangement = Arrangement.spacedBy(20.dp)) {
                if (account == null) TvButton("Continue", { nav.push(TvRoute.Members) }, Modifier.initialFocus(), TvKeyKind.Primary)
                else TvButton("Get a new code", { account.startPairing() }, Modifier.initialFocus(), if (pairing is PairingState.Ended) TvKeyKind.Primary else TvKeyKind.Default)
                if (account != null) TvButton("Use a password instead", { nav.push(TvRoute.PasswordSignIn) }, hPad = 40)
                TvButton("Use a different Home", { account?.forgetHome() }, hPad = 40)
            }
        }
        Column(Modifier.width(620.dp).background(Cos.Panel, RoundedCornerShape(6.dp)).border(2.dp, Cos.Line, RoundedCornerShape(6.dp)).padding(56.dp), horizontalAlignment = Alignment.CenterHorizontally) {
            CosText(code, TvMono(104), maxLines = 1)
            Box(Modifier.padding(top = 36.dp).fillMaxWidth().height(4.dp).background(Color(0x24FFFFFF))) { Box(Modifier.fillMaxHeight().fillMaxWidth(fraction).background(Cos.Accent)) }
            CosText(caption, tvLabel(22).copy(letterSpacing = 2.2.sp), Modifier.padding(top = 20.dp))
        }
    }
    account?.note("pairing")?.let { CosText(it, tvText(20, color = Cos.Dim), Modifier.padding(start = 140.dp, top = 1000.dp)) }
}
private fun TvMono(size: Int) = androidx.compose.ui.text.TextStyle(fontFamily = GeistMono, fontWeight = FontWeight.Medium, fontSize = size.sp, color = Cos.Text, letterSpacing = (0.04f * size).sp)

/** Password sign-in on the television, for households without a second device at hand. */
@Composable
fun TvPasswordSignIn() {
    val nav = LocalTvNav.current; val account = LocalAccount.current ?: return
    var user by remember { mutableStateOf("") }; var pw by remember { mutableStateOf("") }
    val busy = account.busy
    @Composable fun field(value: String, onChange: (String) -> Unit, hint: String, password: Boolean, first: Boolean) {
        var f by remember { mutableStateOf(false) }
        Box(Modifier.padding(top = 24.dp).width(900.dp).height(96.dp).background(Cos.Fill, RoundedCornerShape(4.dp)).border(if (f) 4.dp else 2.dp, if (f) Cos.Text else Cos.Line, RoundedCornerShape(4.dp)).padding(horizontal = 32.dp), contentAlignment = Alignment.CenterStart) {
            if (value.isEmpty()) CosText(hint, tvText(36, color = Cos.Dim))
            androidx.compose.foundation.text.BasicTextField(value, { onChange(it); account.clearError() }, singleLine = true, textStyle = tvText(36, FontWeight.Medium), cursorBrush = androidx.compose.ui.graphics.SolidColor(Cos.Accent),
                visualTransformation = if (password) androidx.compose.ui.text.input.PasswordVisualTransformation() else androidx.compose.ui.text.input.VisualTransformation.None,
                keyboardOptions = androidx.compose.foundation.text.KeyboardOptions(keyboardType = if (password) androidx.compose.ui.text.input.KeyboardType.Password else androidx.compose.ui.text.input.KeyboardType.Text, autoCorrectEnabled = false),
                modifier = Modifier.fillMaxWidth().then(if (first) Modifier.initialFocus() else Modifier).onFocusChangedCompat { f = it })
        }
    }
    Column(Modifier.fillMaxSize().padding(horizontal = 140.dp, vertical = 120.dp)) {
        CosText("SIGN IN ON THIS TELEVISION", tvLabel(22, Cos.Accent).copy(letterSpacing = (0.14f * 22).sp))
        CosText("Sign in", tvDisplay(96), Modifier.padding(top = 24.dp))
        (account.entry as? EntryState.NeedsSignIn)?.let { CosText(it.home + if (it.secure) " · protected connection" else " · local development connection", tvText(28, color = Cos.Muted), Modifier.padding(top = 16.dp)) }
        field(user, { user = it }, "Your name on this Home", false, true)
        field(pw, { pw = it }, "Password", true, false)
        account.error?.let { CosText(it, tvText(28, color = Cos.Bad), Modifier.padding(top = 20.dp)) }
        Row(Modifier.padding(top = 40.dp).focusGroup(), horizontalArrangement = Arrangement.spacedBy(20.dp)) {
            TvButton(if (busy) "Signing in…" else "Sign in", { if (!busy && user.isNotBlank() && pw.isNotEmpty()) account.signIn(user.trim(), pw) }, kind = TvKeyKind.Primary)
            TvButton("Back", { nav.back() })
        }
    }
}

@Composable
fun TvMembers() {
    val nav = LocalTvNav.current; val account = LocalAccount.current
    val members = (account?.entry as? EntryState.NeedsSignIn)?.members ?: if (account == null) LocalTvSource.current.members() else emptyList()
    Column(Modifier.fillMaxSize(), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.Center) {
        CosText("Who’s watching?", tvDisplay(96))
        Row(Modifier.padding(top = 80.dp).focusGroup(), horizontalArrangement = Arrangement.spacedBy(48.dp)) {
            members.forEachIndexed { i, m ->
                var f by remember { mutableStateOf(false) }
                Column(Modifier.width(300.dp), horizontalAlignment = Alignment.CenterHorizontally) {
                    Box(Modifier.size(300.dp).then(if (i == 0) Modifier.initialFocus() else Modifier).tvFocusable({ if (account == null) nav.top(TvRoute.Home) else account.switchMember(m.id) }, { f = it }).background(tint(listOf(215f, 30f, 140f)[i % 3], .3f), RoundedCornerShape(4.dp)), contentAlignment = Alignment.Center) { CosText(m.name.take(1), tvDisplay(140)) }
                    Box(Modifier.padding(top = 14.dp).fillMaxWidth().height(4.dp).background(if (f) Cos.Accent else Color.Transparent))
                    CosText(m.name, tvText(34, FontWeight.SemiBold), Modifier.padding(top = 18.dp)); CosText(m.role, tvText(22, color = Cos.Muted), Modifier.padding(top = 4.dp))
                }
            }
        }
        if (account != null) Row(Modifier.padding(top = 64.dp).focusGroup(), horizontalArrangement = Arrangement.spacedBy(20.dp)) {
            TvButton("Sign in someone else", { nav.push(TvRoute.Pair) }, if (members.isEmpty()) Modifier.initialFocus() else Modifier)
            TvButton("Use a different Home", { account.forgetHome() })
        }
    }
}

// ───────────── row screens ─────────────

@OptIn(ExperimentalComposeUiApi::class)
@Composable
fun TvRows(kind: String) {
    val s = LocalTvSource.current; val nav = LocalTvNav.current
    val lanes = remember(kind, s.version()) {
        when (kind) {
            "home" -> s.lanes()
            "explore" -> s.library(LibraryQuery()).filter { it.genre.isNotBlank() }.groupBy { it.genre }.entries.sortedByDescending { it.value.size }.map { Lane("g-" + it.key, it.key, it.value.map { t -> t.id }) }
            else -> s.collections().map { Lane("c-" + it.id, it.title, it.titleIds) }
        }
    }
    LaunchedEffect(kind) { if (kind == "collections") s.ensureCollections() }
    var focus by remember { mutableStateOf(lanes.firstOrNull()?.titleIds?.firstOrNull()) }
    if (kind == "home" && lanes.none { l -> l.titleIds.any { s.title(it) != null } }) { Box(Modifier.fillMaxSize()) { TvTopNav(); TvStatePanel(s, "Nothing to show yet.") }; return }
    val ft = focus?.let { s.title(it) }
    Box(Modifier.fillMaxSize()) {
        Stage(ft, Modifier.fillMaxSize(), cardTop = 150.dp, cardWidthFraction = .52f, cardAlign = Alignment.End)
        Scrim()
        TvTopNav()
        if (kind == "home" && ft != null) {
            val p = s.progress(ft.id)
            Column(Modifier.padding(start = 96.dp, top = 150.dp).width(980.dp)) {
                CosText(if (p != null && p.fraction > 0f) "CONTINUE WATCHING" else "TONIGHT", tvLabel(22, Cos.Accent).copy(letterSpacing = (0.14f * 22).sp))
                CosText(ft.title, tvDisplay(104), Modifier.padding(top = 12.dp, bottom = 14.dp), maxLines = 1)
                CosText(facts(ft.yearLabel(), ft.genre, ft.lengthLabel()), tvText(26, color = Cos.Muted))
                CosText(ft.synopsis, tvText(26), Modifier.padding(top = 14.dp).widthIn(max = 820.dp), maxLines = 2)
            }
        } else {
            Row(Modifier.padding(start = 96.dp, top = 150.dp), verticalAlignment = Alignment.Bottom, horizontalArrangement = Arrangement.spacedBy(24.dp)) {
                CosText(if (kind == "explore") "Explore" else "Collections", tvDisplay(72).copy(letterSpacing = (-0.03f * 72).sp)); CosText("%02d".format(lanes.size) + if (kind == "explore") " GENRES" else " COLLECTIONS", tvLabel(22).copy(letterSpacing = (0.08f * 22).sp), Modifier.padding(bottom = 12.dp))
            }
        }
        val top = if (kind == "home") 560 else 290
        LazyColumn(Modifier.padding(top = top.dp).fillMaxSize().focusGroup(), contentPadding = PaddingValues(bottom = 80.dp)) {
            items(lanes, key = { it.id }) { lane ->
                val rowLand = kind != "explore" && lane.id != "collections"
                Column(Modifier.height(if (rowLand) 380.dp else 500.dp)) {
                    CosText(lane.label.uppercase(), tvLabel(22), Modifier.padding(horizontal = 96.dp).height(44.dp))
                    LazyRow(Modifier.focusRestorer(), contentPadding = PaddingValues(horizontal = 96.dp, vertical = 14.dp), horizontalArrangement = Arrangement.spacedBy(28.dp)) {
                        items(lane.titleIds, key = { it }) { id ->
                            val t = s.title(id) ?: return@items
                            if (rowLand) TvLandscapeTile(t, s.progress(id), 400, 225, { focus = id }, { nav.push(TvRoute.Detail(id)) }, if (lane === lanes.first() && id == lane.titleIds.first() && nav.dialog == null) Modifier.initialFocus() else Modifier, caption = if (lane.id == "collections") s.collections().firstOrNull { it.titleIds.firstOrNull() == id }?.title else null)
                            else TvPosterTile(t, s.progress(id), { focus = id }, { nav.push(TvRoute.Detail(id)) }, if (lane === lanes.first() && id == lane.titleIds.first() && nav.dialog == null) Modifier.initialFocus() else Modifier)
                        }
                    }
                }
            }
        }
        HintBar()
    }
}

@Composable
fun TvLibrary(filter0: String) {
    val s = LocalTvSource.current; val nav = LocalTvNav.current
    var filter by remember(filter0) { mutableStateOf(filter0) }
    val filters = listOf("all" to "All", "watchlist" to "Watchlist", "history" to "History", "films" to "Films", "series" to "Series") + s.genres().take(2).map { "g:$it" to it }
    val items: List<CinemaTitle> = remember(filter, s.version()) {
        when {
            filter == "watchlist" -> s.watchlist().mapNotNull { s.title(it) }
            filter == "history" -> s.history().mapNotNull { s.title(it.titleId) }
            filter == "films" -> s.library(LibraryQuery(kind = LibraryKind.Film))
            filter == "series" -> s.library(LibraryQuery(kind = LibraryKind.Series))
            filter.startsWith("g:") -> s.library(LibraryQuery(genre = filter.removePrefix("g:")))
            else -> s.library(LibraryQuery())
        }
    }
    var focus by remember(filter) { mutableStateOf(items.firstOrNull()?.id) }
    Box(Modifier.fillMaxSize()) {
        Stage(focus?.let { s.title(it) }, Modifier.fillMaxSize(), dim = .35f, cardTop = 150.dp, cardWidthFraction = .5f, cardAlign = Alignment.End)
        Scrim(); TvTopNav()
        Row(Modifier.padding(start = 96.dp, top = 150.dp), verticalAlignment = Alignment.Bottom, horizontalArrangement = Arrangement.spacedBy(24.dp)) {
            CosText(filters.first { it.first == filter }.second.let { if (filter == "all") "Library" else it }, tvDisplay(72)); CosText("${items.size} TITLES", tvLabel(22).copy(letterSpacing = (0.08f * 22).sp), Modifier.padding(bottom = 12.dp))
        }
        Row(Modifier.padding(start = 96.dp, top = 290.dp).focusGroup(), horizontalArrangement = Arrangement.spacedBy(14.dp)) {
            filters.forEach { (k, l) ->
                val on = k == filter
                Box(Modifier.height(60.dp).tvFocusable({ filter = k }).background(if (on) Color(0x24FFFFFF) else Color(0x80050506), RoundedCornerShape(4.dp)).border(2.dp, if (on) Cos.Text.copy(alpha = .5f) else Cos.Line, RoundedCornerShape(4.dp)).padding(horizontal = 28.dp), contentAlignment = Alignment.Center) { CosText(l, tvText(26, FontWeight.SemiBold)) }
            }
        }
        if (items.isEmpty()) Column(Modifier.padding(start = 96.dp, top = 440.dp)) { CosText("Nothing here yet", tvDisplay(64)); CosText("Add a title to your Watchlist and it waits here.", tvText(28, color = Cos.Muted), Modifier.padding(top = 12.dp)) }
        else {
            val land = filter == "history"
            LazyVerticalGrid(GridCells.Fixed(if (land) 4 else 6), Modifier.padding(top = 400.dp).fillMaxSize().focusRestorer(), contentPadding = PaddingValues(start = 96.dp, end = 96.dp, bottom = 80.dp, top = 16.dp), horizontalArrangement = Arrangement.spacedBy(28.dp), verticalArrangement = Arrangement.spacedBy(28.dp)) {
                items(items, key = { it.id }) { t -> if (land) TvLandscapeTile(t, s.progress(t.id), 400, 225, { focus = t.id }, { nav.push(TvRoute.Detail(t.id)) }) else TvPosterTile(t, s.progress(t.id), { focus = t.id }, { nav.push(TvRoute.Detail(t.id)) }, width = 240, height = 360) }
            }
        }
        HintBar()
    }
}

// ───────────── search ─────────────

@Composable
fun TvSearch() {
    val s = LocalTvSource.current; val nav = LocalTvNav.current
    val q = nav.query
    LaunchedEffect(q) { if (q.isNotBlank()) s.ensureLibrary(LibraryQuery(q = q)) }
    val hits = remember(q, s.version()) { if (q.isBlank()) (s.lanes().firstOrNull { it.id == "recent" } ?: s.lanes().firstOrNull())?.titleIds.orEmpty().mapNotNull { s.title(it) } else s.library(LibraryQuery(q = q)) }
    var focus by remember { mutableStateOf<String?>(null) }
    Box(Modifier.fillMaxSize()) {
        Stage(focus?.let { s.title(it) }, Modifier.fillMaxSize(), dim = .55f, cardTop = 150.dp, cardWidthFraction = .4f, cardAlign = Alignment.End)
        Scrim(.96f); TvTopNav()
        Row(Modifier.padding(start = 96.dp, end = 96.dp, top = 140.dp).fillMaxWidth().height(104.dp).border(0.dp, Color.Transparent), verticalAlignment = Alignment.CenterVertically) {
            CosText(if (q.isEmpty()) "" else q, tvDisplay(64).copy(letterSpacing = (-0.03f * 64).sp))
            Box(Modifier.padding(horizontal = 6.dp).size(4.dp, 60.dp).background(Cos.Accent))
            if (q.isEmpty()) CosText("Search titles, genres and years", tvDisplay(64).copy(color = Cos.Dim), Modifier.padding(start = 10.dp))
        }
        Box(Modifier.padding(start = 96.dp, end = 96.dp, top = 244.dp).fillMaxWidth().height(2.dp).background(Cos.Line))
        Column(Modifier.padding(start = 96.dp, top = 276.dp).focusGroup(), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            listOf(('A'..'M').map { it.toString() }, ('N'..'Z').map { it.toString() }).forEachIndexed { ri, row ->
                Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) { row.forEachIndexed { ci, k -> TvButton(k, { nav.query += k.lowercase() }, Modifier.defaultMinSize(minWidth = 104.dp).then(if (ri == 0 && ci == 0) Modifier.initialFocus() else Modifier), height = 72, hPad = 28) } }
            }
            Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                TvButton("Space", { nav.query += " " }, height = 72, hPad = 28); TvButton("Delete", { nav.query = nav.query.dropLast(1) }, height = 72, hPad = 28); TvButton("Clear", { nav.query = "" }, height = 72, hPad = 28)
            }
        }
        Column(Modifier.padding(top = 556.dp).fillMaxWidth().height(460.dp)) {
            CosText(if (q.isBlank()) "RECENTLY ADDED" else "${hits.size} RESULTS", tvLabel(22), Modifier.padding(horizontal = 96.dp).height(44.dp))
            if (hits.isEmpty()) Column(Modifier.padding(horizontal = 96.dp, vertical = 20.dp)) { CosText("Nothing matches", tvDisplay(64)); CosText("Search looks at titles, genres and years across every Home you can reach.", tvText(28, color = Cos.Muted), Modifier.padding(top = 12.dp)) }
            else LazyRow(Modifier.focusRestorer(), contentPadding = PaddingValues(horizontal = 96.dp, vertical = 10.dp), horizontalArrangement = Arrangement.spacedBy(28.dp)) {
                items(hits, key = { it.id }) { t -> TvLandscapeTile(t, s.progress(t.id), 420, 236, { focus = t.id }, { nav.push(TvRoute.Detail(t.id)) }) }
            }
        }
        HintBar()
    }
}

// ───────────── detail ─────────────

@Composable
fun TvDetail(id: String) {
    val s = LocalTvSource.current; val nav = LocalTvNav.current
    val t = s.title(id)
    LaunchedEffect(id, t == null, t?.let { it.kind == TitleKind.Series && it.seasons.isEmpty() } == true) { s.ensureTitle(id) }
    if (t == null) { TvStatePanel(s, "This title can’t be loaded right now."); return }
    val p = s.progress(id); val series = t.kind == TitleKind.Series
    val inList = id in s.watchlist()
    val remote = "home" !in t.sources
    val allEps = t.seasons.flatten()
    val curEp = p?.episode?.let { (sn, en) -> allEps.firstOrNull { it.season == sn && it.number == en } }
    val target: String? = t.playTarget(p)
    val play = { what: String?, start: Double? -> nav.push(TvRoute.Player(id, play = what?.takeIf { it != id }, startSeconds = start)) }
    val epSeason = t.seasons.firstOrNull { l -> l.any { it == curEp } } ?: t.seasons.firstOrNull().orEmpty()
    Box(Modifier.fillMaxSize()) {
        Stage(t, Modifier.fillMaxSize(), cardTop = 150.dp, cardWidthFraction = .5f, cardAlign = Alignment.End)
        Scrim(.9f)
        Column(Modifier.padding(start = 96.dp, top = 100.dp).width(1100.dp)) {
            CosText((if (series) "SERIES" else "FILM") + (t.genre.takeIf { it.isNotBlank() }?.let { " · " + it.uppercase() } ?: ""), tvLabel(22, Cos.Accent).copy(letterSpacing = (0.14f * 22).sp))
            CosText(t.title, tvDisplay(if (series) 112 else 128), Modifier.padding(top = 16.dp, bottom = 18.dp), maxLines = 2)
            Row(horizontalArrangement = Arrangement.spacedBy(22.dp), verticalAlignment = Alignment.CenterVertically) {
                if (t.year > 0) CosText("${t.year}", tvText(26))
                if (series) { if (allEps.isNotEmpty()) CosText("${allEps.size} episodes", tvText(26)) } else if (t.runtimeMin > 0) CosText(runLabel(t.runtimeMin), tvText(26))
                if (t.quality.isNotBlank()) Box(Modifier.border(2.dp, Cos.Line, RoundedCornerShape(3.dp)).padding(horizontal = 10.dp)) { CosText(t.quality, tvText(22, FontWeight.SemiBold)) }
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) { Box(Modifier.size(12.dp).background(if (remote) Cos.Remote else Cos.Ok, CircleShape)); CosText(if (remote) s.homes().firstOrNull { it.id in t.sources }?.name ?: "Another Home" else "This Home", tvText(26, color = Cos.Muted)) }
            }
            if (p != null && p.fraction > 0f && p.state != ThreadState.Watched) Row(Modifier.padding(top = 28.dp).widthIn(max = 760.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(22.dp)) {
                Thread(p.fraction, p.state, Modifier.weight(1f), secondFraction = p.secondFraction, large = true, showWords = false)
                CosText((p.episode?.let { "S${it.first} E${it.second} · " } ?: "") + "${p.minutesLeft} min left", tvText(22, color = Cos.Muted))
            }
            if (t.synopsis.isNotBlank()) CosText(t.synopsis, tvText(26), Modifier.padding(top = 22.dp).widthIn(max = 900.dp), maxLines = 2)
            Row(Modifier.padding(top = 36.dp).focusGroup(), horizontalArrangement = Arrangement.spacedBy(20.dp)) {
                if (target != null) TvButton(if (p != null && p.fraction in .001f..0.999f) "Resume" + (p.episode?.let { " · S${it.first} E${it.second}" } ?: "") + " · ${p.minutesLeft} min left" else "Play", {
                    if (p?.state == ThreadState.TwoPlaces) nav.dialog = TvDialog("TWO PLACES · ${t.title.uppercase()}", "Where do you want to resume?", "This title has a different place on another device. Nothing is overwritten until you choose.", listOf("Resume" to { play(target, null) }, "Decide later" to {}))
                    else play(target, null) }, Modifier.initialFocus(key = id), TvKeyKind.Primary)
                if (target != null && p != null && p.fraction > 0f && !series) TvButton("Start over", { play(target, 0.0) })
                TvButton(if (inList) "On your Watchlist" else "Add to Watchlist", { s.toggleWatchlist(id) }, if (target == null) Modifier.initialFocus(key = id) else Modifier)
            }
        }
        val label = if (series) (epSeason.firstOrNull()?.let { "SEASON ${it.season} · EPISODES" } ?: "EPISODES") else "MORE LIKE THIS"
        Column(Modifier.align(Alignment.BottomStart).fillMaxWidth().height(400.dp)) {
            CosText(label, tvLabel(22), Modifier.padding(horizontal = 96.dp).height(44.dp))
            LazyRow(Modifier.focusRestorer(), contentPadding = PaddingValues(horizontal = 96.dp, vertical = 10.dp), horizontalArrangement = Arrangement.spacedBy(28.dp)) {
                if (series) items(epSeason, key = { it.id ?: "${it.season}-${it.number}" }) { e ->
                    val cur = p?.episode == (e.season to e.number)
                    TvLandscapeTile(t, if (cur) p else null, 400, 225, {}, { if (e.playable) play(e.id ?: id, null) }, title = "%02d · %s".format(e.number, e.title), caption = when { !e.playable -> "Not available"; e.watched -> "Watched"; cur -> "${p?.minutesLeft} min left"; e.runtimeMin > 0 -> "${e.runtimeMin} min"; else -> "" })
                } else items((s.library(LibraryQuery(genre = t.genre.takeIf { it.isNotBlank() })).filter { it.id != id } + s.titles().filter { it.id != id }).distinctBy { it.id }.take(8), key = { it.id }) { o -> TvLandscapeTile(o, s.progress(o.id), 400, 225, {}, { nav.push(TvRoute.Detail(o.id)) }) }
            }
        }
        HintBar()
    }
}

/** Loading, unreachable or empty, in the Home's words. A television plays only from its Home, so this is all it can say. */
@Composable
fun TvStatePanel(s: CinemaSource, fallback: String) {
    val account = LocalAccount.current
    Box(Modifier.fillMaxSize()) {
        Column(Modifier.padding(start = 96.dp, top = 220.dp).width(1200.dp).focusGroup()) {
            val (kick, head, body) = when (s.homeState()) {
                HomeState.Loading -> Triple("OPENING YOUR HOME", "One moment", "Fetching what you can watch.")
                HomeState.Unreachable -> Triple("CAN’T REACH YOUR HOME", "Can’t reach your Home", s.unavailableReason() ?: "This television plays only from your Home, so nothing can start until it answers.")
                HomeState.Empty -> Triple("NOTHING HERE YET", "Nothing to watch yet", "Your Home has no titles you can see. Its owner adds libraries, or shares one with you, in Helix Control.")
                else -> Triple("NOT AVAILABLE", "Not available", fallback)
            }
            CosText(kick, tvLabel(22, if (s.homeState() == HomeState.Unreachable) Cos.Attn else Cos.Accent).copy(letterSpacing = (0.1f * 22).sp))
            CosText(head, tvDisplay(88), Modifier.padding(top = 14.dp))
            CosText(body, tvText(28, color = Cos.Muted), Modifier.padding(top = 16.dp).widthIn(max = 1000.dp))
            Row(Modifier.padding(top = 40.dp), horizontalArrangement = Arrangement.spacedBy(20.dp)) {
                if (s.homeState() != HomeState.Loading) TvButton("Try again", { s.reload() }, Modifier.initialFocus(), TvKeyKind.Primary)
                if (account != null) TvButton("Switch member", { account.addMember() }, if (s.homeState() == HomeState.Loading) Modifier.initialFocus() else Modifier)
            }
        }
        HintBar()
    }
}

// ───────────── settings ─────────────

@Composable
fun TvSettings() {
    val s = LocalTvSource.current; val nav = LocalTvNav.current; val account = LocalAccount.current; val connect = LocalConnect.current
    val me = currentMember(account, s)
    val home = (account?.entry as? EntryState.Ready)?.home ?: "This Home"
    val reachable = s.homeState() != HomeState.Unreachable
    Box(Modifier.fillMaxSize()) {
        TvTopNav()
        Column(Modifier.padding(start = 96.dp, top = 150.dp).width(1300.dp)) {
            CosText("Settings", tvDisplay(72))
            Column(Modifier.padding(top = 36.dp).focusGroup(), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                buildList<Triple<Triple<String, String, String>, Boolean, () -> Unit>> {
                    add(Triple(Triple("This television", "Signed in as ${me?.name ?: "a member"} · $home · its own sign-in", if (reachable) "CONNECTED" else "CAN’T REACH"), false) {})
                    connect?.receiving?.let { on -> add(Triple(Triple("Play from my other devices", "Lets your phone or tablet send what you’re watching here. Each request asks on screen first.", if (on) "ON" else "OFF"), true) { connect.setReceiving(!on) }) }
                    add(Triple(Triple("Switch member", "Each member keeps their own place.", ""), true) { account?.addMember() ?: nav.top(TvRoute.Members) })
                    if (account != null) add(Triple(Triple("Sign out", "Signs ${me?.name ?: "this member"} out of this television.", ""), true) { account.signOut() })
                    if (account != null) add(Triple(Triple("Use a different Home", "Forgets $home on this television.", ""), true) { account.forgetHome() })
                }.forEachIndexed { i, (row, focusable, go) ->
                    val (l, d, v) = row
                    Row(Modifier.fillMaxWidth().height(104.dp).then(if (i == 0) Modifier.initialFocus() else Modifier).tvFocusable({ if (focusable) go() }, scale = 1.02f).background(Cos.Panel, RoundedCornerShape(4.dp)).padding(horizontal = 32.dp), verticalAlignment = Alignment.CenterVertically) {
                        Column(Modifier.weight(1f)) { CosText(l, tvText(30, FontWeight.SemiBold)); CosText(d, tvText(22, color = Cos.Muted)) }
                        if (v.isNotEmpty()) CosText(v, tvLabel(22, if (v == "CONNECTED" || v == "ON") Cos.Ok else if (v == "CAN’T REACH") Cos.Attn else Cos.Muted))
                    }
                }
            }
        }
        HintBar()
    }
}

// ───────────── screening ─────────────

private fun clock(ms: Long): String { val sec = ms / 1000; val h = sec / 3600; val m = sec % 3600 / 60; val x = sec % 60; return "%d:%02d:%02d".format(h, m, x) }

/** Screening on the television over [LocalScreening]; without one it says playback is not available here. */
@Composable
fun TvPlayer(r: TvRoute.Player) {
    val s = LocalTvSource.current; val nav = LocalTvNav.current
    val t = s.title(r.id)
    val screening = LocalScreening.current
    if (t == null || screening == null) { TvStatePanel(s, if (screening == null) "This build has no player." else "This title can’t be loaded right now."); return }
    // A series opened from a row names no episode: play the one it resumes at, once its episodes are loaded.
    val playId = r.play ?: t.playTarget(s.progress(r.id))
    if (playId == null) {
        LaunchedEffect(r.id) { s.ensureTitle(r.id) }
        val waited by produceState(false, r.id) { kotlinx.coroutines.delay(10_000); value = true }
        Box(Modifier.fillMaxSize().background(Color.Black), contentAlignment = Alignment.Center) { CosText(if (waited) "NOTHING TO PLAY YET" else "LOADING", tvLabel(22, Cos.Muted)) }
        return
    }
    val ss = screening.session(playId, r.id, r.startSeconds)
    val scope = rememberCoroutineScope()
    var leaving by remember { mutableStateOf(false) }
    val leave: () -> Unit = { if (!leaving) { leaving = true; scope.launch { runCatching { ss.finish() }; s.refreshProgress(r.id); nav.back() } } }
    androidx.activity.compose.BackHandler(nav.dialog == null) { leave() }
    LaunchedEffect(ss.closed) { if (ss.closed) leave() }
    LaunchedEffect(ss) { ss.begin() }
    var panel by remember { mutableStateOf<String?>(null) }
    val phase = ss.phase
    val playing = (phase as? ScreeningPhase.Active)?.playing == true
    val total = ss.durationMs.coerceAtLeast(0); val pos = ss.positionMs.coerceAtLeast(0)
    // Decisions the player needs are television dialogs, so they take focus the same way.
    LaunchedEffect(phase, ss.conflictAtMs) {
        nav.dialog = when {
            ss.conflictAtMs != null -> TvDialog("WATCHED ON ANOTHER DEVICE", "Where do you want to resume?", "This title is now at ${clock(ss.conflictAtMs!!)} on another device.", listOf("Jump to ${clock(ss.conflictAtMs!!)}" to { ss.adoptOther() }, "Keep my place" to { ss.keepMine() }))
            phase is ScreeningPhase.SwitchOffer -> TvDialog("PLAYBACK INTERRUPTED · ${phase.resumeLabel.uppercase()}", phase.message, "Another copy can continue from your place.", phase.options.take(2).mapIndexed { i, o -> o to { ss.switchTo(i) } } + ("Stop" to leave))
            phase is ScreeningPhase.Failed -> TvDialog("CAN’T PLAY THIS", "Playback stopped", phase.message, (if (phase.canRetry) listOf("Try again" to { ss.retry() }) else emptyList()) + ("Go back" to leave))
            phase == ScreeningPhase.Ended -> TvDialog("FINISHED", t.title, "", (ss.nextPlayId?.let { n -> listOf("Play the next episode" to { nav.stack[nav.stack.lastIndex] = TvRoute.Player(r.id, play = n) }) } ?: emptyList()) + ("Back to details" to leave), attention = false)
            else -> nav.dialog?.takeIf { false }
        }
    }
    // Remote media keys work wherever focus is (play/pause, rewind, fast-forward), as on the Wave VI television player.
    Box(Modifier.fillMaxSize().background(Color.Black).onPreviewKeyEvent { e ->
        if (e.type != KeyEventType.KeyDown || nav.dialog != null) false else when (e.key) {
            Key.MediaPlayPause -> { ss.playPause(); true }
            Key.MediaPlay -> { if (!playing) ss.playPause(); true }
            Key.MediaPause -> { if (playing) ss.playPause(); true }
            Key.MediaRewind -> { ss.seekBy(-10_000); true }
            Key.MediaFastForward -> { ss.seekBy(10_000); true }
            else -> false
        }
    }) {
        ss.Surface(Modifier.fillMaxSize())
        Box(Modifier.fillMaxSize().background(Brush.verticalGradient(0f to Color(0xB3000000), .3f to Color.Transparent, .62f to Color.Transparent, 1f to Color(0xE6000000))))
        Column(Modifier.padding(start = 96.dp, top = 60.dp)) {
            CosText(ss.title?.takeIf { it != t.title }?.let { "${t.title} · $it" } ?: t.title, tvText(36, FontWeight.SemiBold)); Row(Modifier.padding(top = 4.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) { Box(Modifier.size(10.dp).background(Cos.Ok, CircleShape)); CosText(ss.sourceLabel + (t.quality.takeIf { it.isNotBlank() }?.let { " · $it" } ?: ""), tvText(22, color = Cos.Muted)) }
        }
        ss.badge?.let { b -> Box(Modifier.align(Alignment.TopEnd).padding(end = 96.dp, top = 64.dp).border(2.dp, Cos.Line, RoundedCornerShape(3.dp)).padding(horizontal = 14.dp, vertical = 6.dp)) { CosText(b, tvLabel(18, Cos.Muted)) } }
        if (phase == ScreeningPhase.Preparing || (phase as? ScreeningPhase.Active)?.buffering == true) CosText("LOADING", tvLabel(22, Cos.Muted), Modifier.align(Alignment.Center))
        Column(Modifier.align(Alignment.BottomStart).padding(horizontal = 96.dp).padding(bottom = 90.dp).fillMaxWidth()) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(24.dp)) {
                CosText(clock(pos), tvText(26, FontWeight.Medium))
                // Focusable timeline: LEFT/RIGHT seek 10 s while it holds focus.
                var f by remember { mutableStateOf(false) }
                Box(Modifier.weight(1f).height(48.dp).initialFocus().onKeyEvent { e ->
                    if (e.type == KeyEventType.KeyDown) when (e.key) { Key.DirectionLeft -> { ss.seekBy(-10_000); true }; Key.DirectionRight -> { ss.seekBy(10_000); true }; else -> false } else false
                }.tvFocusable({ ss.playPause() }, { f = it }, scale = 1f).padding(vertical = 4.dp), contentAlignment = Alignment.Center) {
                    Thread(if (total > 0) pos.toFloat() / total else 0f, ThreadState.Saved, Modifier.fillMaxWidth(), large = true, showWords = false)
                }
                CosText("−" + clock((total - pos).coerceAtLeast(0)), tvText(26, color = Cos.Muted))
            }
            Row(Modifier.padding(top = 24.dp).focusGroup(), horizontalArrangement = Arrangement.spacedBy(14.dp)) {
                TvButton("−10", { ss.seekBy(-10_000) }, height = 72, hPad = 32, fontSize = 26)
                TvButton(if (playing) "Pause" else "Play", { ss.playPause() }, kind = TvKeyKind.Primary, height = 72, hPad = 40, fontSize = 26)
                TvButton("+10", { ss.seekBy(10_000) }, height = 72, hPad = 32, fontSize = 26)
                Spacer(Modifier.width(40.dp))
                if (ss.audio.size > 1) TvButton("Audio", { panel = "Audio" }, height = 72, hPad = 32, fontSize = 26)
                if (ss.subtitles.isNotEmpty()) TvButton("Subtitles", { panel = "Subtitles" }, height = 72, hPad = 32, fontSize = 26)
            }
        }
        CosText("◀ ▶ SEEK ON THE TIMELINE · ▲ ▼ MOVE · OK SELECT · BACK", tvLabel(18, Cos.Dim).copy(letterSpacing = 1.5.sp), Modifier.align(Alignment.BottomEnd).padding(end = 96.dp, bottom = 28.dp))
        panel?.let { k -> SidePanel(k, ss, { panel = null }) }
    }
}

@Composable
private fun SidePanel(kind: String, ss: ScreeningSession, onClose: () -> Unit) {
    val rows = if (kind == "Audio") ss.audio else listOf(TrackChoice("", "Off", ss.subtitles.none { it.selected })) + ss.subtitles
    BackHandlerPanel(onClose)
    Box(Modifier.fillMaxSize().background(Color(0x66000000))) {
        Column(Modifier.align(Alignment.CenterEnd).fillMaxHeight().width(640.dp).background(Cos.Panel).border(2.dp, Cos.Line).padding(48.dp).testTag("tv-panel").focusProperties { exit = { FocusRequester.Cancel } }.focusGroup()) {
            CosText(kind.uppercase(), tvLabel(22)); Spacer(Modifier.height(24.dp))
            rows.forEachIndexed { i, r -> Row(Modifier.fillMaxWidth().height(88.dp).then(if (i == 0) Modifier.initialFocus() else Modifier).tvFocusable({ if (r.available) { if (kind == "Audio") ss.selectAudio(r.id) else ss.selectSubtitle(r.id.ifEmpty { null }) }; onClose() }, scale = 1.02f).padding(horizontal = 24.dp), verticalAlignment = Alignment.CenterVertically) {
                CosText(r.label, tvText(30, if (r.selected) FontWeight.SemiBold else FontWeight.Normal, if (r.selected) Cos.Text else if (r.available) Cos.Muted else Cos.Dim), Modifier.weight(1f)); if (r.selected) CosText("✓", tvText(30, color = Cos.Accent)) } }
        }
    }
}
@Composable private fun BackHandlerPanel(onClose: () -> Unit) = androidx.activity.compose.BackHandler(true, onClose)

// ───────────── dialogs ─────────────

@Composable
fun TvDialogHost(d: TvDialog) {
    val nav = LocalTvNav.current
    Box(Modifier.fillMaxSize().background(Color(0x99000000)), contentAlignment = Alignment.Center) {
        Column(Modifier.width(1180.dp).background(Cos.Panel, RoundedCornerShape(4.dp)).border(2.dp, if (!d.attention) Cos.Line else Cos.AttnLine, RoundedCornerShape(4.dp)).padding(48.dp).testTag("tv-dialog").focusProperties { exit = { FocusRequester.Cancel } }.focusGroup()) {
            CosText(d.kick, tvLabel(22, if (!d.attention) Cos.Accent else Cos.Attn).copy(letterSpacing = (0.1f * 22).sp))
            CosText(d.title, tvText(52, FontWeight.Light), Modifier.padding(top = 14.dp))
            if (d.body.isNotBlank()) CosText(d.body, tvText(26, color = Cos.Muted), Modifier.padding(top = 14.dp))
            Row(Modifier.padding(top = 36.dp), horizontalArrangement = Arrangement.spacedBy(20.dp)) {
                d.actions.forEachIndexed { i, (b, go) -> TvButton(b, { if (nav.dialog == d) nav.dialog = null; go() }, if (i == 0) Modifier.initialFocus(key = d) else Modifier, if (i == 0) TvKeyKind.Primary else TvKeyKind.Default, height = 80, hPad = 36) }
            }
        }
    }
}
