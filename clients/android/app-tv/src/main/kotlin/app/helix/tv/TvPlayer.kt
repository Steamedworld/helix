package app.helix.tv

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.focusable
import androidx.compose.foundation.layout.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.input.key.*
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.lifecycle.viewmodel.compose.viewModel
import androidx.lifecycle.viewmodel.initializer
import androidx.lifecycle.viewmodel.viewModelFactory
import androidx.media3.ui.AspectRatioFrameLayout
import androidx.media3.ui.PlayerView
import androidx.navigation.NavHostController
import app.helix.android.*
import app.helix.data.TrackOption
import app.helix.playback.PlaybackState
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

/** Pure mapping of remote keys to player actions; unit-tested without Android. */
enum class RemoteAction { TogglePlay, SeekBack, SeekForward, ShowMenu, ShowControls, None }
fun remoteActionFor(controlsVisible: Boolean, key: Key): RemoteAction = when (key) {
    Key.DirectionCenter, Key.Enter, Key.NumPadEnter, Key.MediaPlayPause, Key.Spacebar -> if (controlsVisible || key == Key.MediaPlayPause) RemoteAction.TogglePlay else RemoteAction.ShowControls
    Key.MediaPlay, Key.MediaPause -> RemoteAction.TogglePlay
    Key.DirectionLeft, Key.MediaRewind -> RemoteAction.SeekBack
    Key.DirectionRight, Key.MediaFastForward -> RemoteAction.SeekForward
    Key.DirectionUp, Key.DirectionDown, Key.Menu -> RemoteAction.ShowMenu
    else -> RemoteAction.None
}

@androidx.annotation.OptIn(androidx.media3.common.util.UnstableApi::class)
@Composable
fun TvPlayer(nav: NavHostController, id: String, resume: Double?, castHandoffId: String? = null) {
    val app = LocalContext.current.applicationContext as android.app.Application
    val vm: PlayerViewModel = viewModel(key = "tv-player-$id", factory = viewModelFactory { initializer { PlayerViewModel(app, id, resume) } })
    val state by vm.state.collectAsState(); val pos by vm.positionMs.collectAsState()
    val title by vm.title.collectAsState(); val next by vm.nextEpisodeId.collectAsState()
    val scope = rememberCoroutineScope()
    var controls by remember { mutableStateOf(true) }
    var menu by remember { mutableStateOf(false) }
    var bump by remember { mutableIntStateOf(0) }
    val focus = remember { FocusRequester() }
    LaunchedEffect(Unit) { vm.begin(); runCatching { focus.requestFocus() } }
    if (castHandoffId != null) CastBridge(vm, castHandoffId) { nav.popBackStack() }
    LaunchedEffect(bump, controls, state) { if (controls && (state as? PlaybackState.Active)?.playing == true) { delay(4000); controls = false } }
    val leave: () -> Unit = { scope.launch { vm.finish(); nav.popBackStack() } }
    BackHandler { if (menu) menu = false else leave() }

    Box(Modifier.fillMaxSize().background(Color.Black).focusRequester(focus).focusable().onPreviewKeyEvent { ev ->
        if (menu || ev.type != KeyEventType.KeyDown) return@onPreviewKeyEvent false
        val a = remoteActionFor(controls, ev.key)
        when (a) {
            RemoteAction.TogglePlay -> { vm.playPause(); controls = true; bump++ }
            RemoteAction.SeekBack -> { vm.seekBy(-10_000); controls = true; bump++ }
            RemoteAction.SeekForward -> { vm.seekBy(30_000); controls = true; bump++ }
            RemoteAction.ShowMenu -> { controls = true; menu = true }
            RemoteAction.ShowControls -> { controls = true; bump++ }
            RemoteAction.None -> return@onPreviewKeyEvent false
        }
        true
    }) {
        AndroidView(factory = { ctx -> PlayerView(ctx).apply { useController = false; isFocusable = false; resizeMode = AspectRatioFrameLayout.RESIZE_MODE_FIT; player = vm.engine.player } },
            update = { it.player = vm.engine.player }, modifier = Modifier.fillMaxSize())
        when (val s = state) {
            PlaybackState.Idle, PlaybackState.Preparing -> CircularProgressIndicator(Modifier.align(Alignment.Center))
            is PlaybackState.Active -> if (s.buffering) CircularProgressIndicator(Modifier.align(Alignment.Center))
            PlaybackState.Ended -> Row(Modifier.align(Alignment.Center), horizontalArrangement = Arrangement.spacedBy(16.dp)) {
                next?.let { n -> TvButton("Play next episode", { nav.navigate(TvRoutes.player(n, null)) { popUpTo(TvRoutes.player(id, null)) { inclusive = true } } }, initialFocus = true, primary = true) }
                TvButton("Back to details", leave, initialFocus = next == null)
            }
            is PlaybackState.Failed -> Column(Modifier.align(Alignment.Center), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(12.dp)) {
                Text("Can't play this", style = MaterialTheme.typography.titleLarge, color = Color.White); Text(s.message, color = Color.White)
                Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) { if (s.canRetry) TvButton("Try again", { vm.retry() }, initialFocus = true, primary = true); TvButton("Go back", leave, initialFocus = !s.canRetry) }
            }
            is PlaybackState.SwitchOffer -> Column(Modifier.align(Alignment.Center).background(Color(0xCC000000)).padding(24.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                Text("This copy stopped working. Continue from ${formatTime((s.resumeAtSeconds * 1000).toLong())} on another copy?", color = Color.White, style = MaterialTheme.typography.titleMedium)
                s.plan.alternatives.forEachIndexed { i, a -> TvButton(if (a.local) "This Home · copy ${i + 1}" else "${a.home.ifBlank { "Another Home" }} · copy ${i + 1}", { vm.switchTo(a) }, initialFocus = i == 0, primary = i == 0) }
                TvButton("Stop", leave)
            }
        }
        val other by vm.conflict.collectAsState()
        other?.let { o ->
            Column(Modifier.align(Alignment.Center).background(Color(0xE6000000)).padding(24.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                Text("This title is at ${formatTime((o.position_seconds * 1000).toLong())} on another device.", color = Color.White, style = MaterialTheme.typography.titleMedium)
                TvButton("Jump to ${formatTime((o.position_seconds * 1000).toLong())}", { vm.adoptOtherDevice() }, initialFocus = true, primary = true)
                TvButton("Keep my place", { vm.keepThisDevice() })
            }
        }
        val a = state as? PlaybackState.Active
        if (controls && a != null && !menu) Column(Modifier.align(Alignment.BottomCenter).fillMaxWidth().background(Color(0x99000000)).padding(32.dp)) {
            Text(title ?: "", color = Color.White, style = MaterialTheme.typography.titleLarge)
            LinearProgressIndicator(progress = { (pos.toFloat() / a.durationMs.coerceAtLeast(1)).coerceIn(0f, 1f) }, modifier = Modifier.fillMaxWidth().padding(vertical = 12.dp))
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                Text(formatTime(pos), color = Color.White); Text(if (a.playing) "OK to pause · ◀ ▶ to seek · ▲ for audio & subtitles" else "OK to play", color = Color.White); Text(formatTime(a.durationMs), color = Color.White)
            }
        }
        if (menu) TrackMenu(vm.audioTracks, vm.subtitleTracks, { vm.selectAudio(it.typeIndex); menu = false }, { t -> vm.selectSubtitle(t); menu = false }, { menu = false }, Modifier.align(Alignment.CenterEnd))
    }
}

@Composable
private fun TrackMenu(audio: List<TrackOption>, subs: List<TrackOption>, onAudio: (TrackOption) -> Unit, onSub: (TrackOption?) -> Unit, close: () -> Unit, modifier: Modifier) {
    Column(modifier.width(420.dp).fillMaxHeight().background(Color(0xEE161311)).padding(24.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        if (audio.size > 1) { Text("Audio", style = MaterialTheme.typography.titleLarge, color = Color.White); audio.forEachIndexed { i, t -> TvButton(t.label.ifBlank { t.language ?: "Track ${i + 1}" }, { onAudio(t) }, initialFocus = i == 0) } }
        Text("Subtitles", style = MaterialTheme.typography.titleLarge, color = Color.White)
        TvButton("Off", { onSub(null) }, initialFocus = audio.size <= 1)
        subs.forEach { t -> TvButton(t.label.ifBlank { t.language ?: "Subtitles" } + if (t.burnIn) " (restarts stream)" else "", { onSub(t) }) }
        TvButton("Close", close)
    }
}
