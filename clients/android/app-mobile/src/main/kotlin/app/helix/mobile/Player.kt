package app.helix.mobile

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.filled.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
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
import app.helix.design.HelixA11y
import app.helix.playback.PlaybackState
import kotlinx.coroutines.launch

@androidx.annotation.OptIn(androidx.media3.common.util.UnstableApi::class)
@Composable
fun PlayerScreen(nav: NavHostController, id: String, resume: Double?, activity: MainActivity) {
    val app = LocalContext.current.applicationContext as android.app.Application
    val vm: PlayerViewModel = viewModel(key = "player-$id", factory = viewModelFactory { initializer { PlayerViewModel(app, id, resume) } })
    val state by vm.state.collectAsState()
    val pos by vm.positionMs.collectAsState()
    val title by vm.title.collectAsState()
    val next by vm.nextEpisodeId.collectAsState()
    val scope = rememberCoroutineScope()
    var controls by remember { mutableStateOf(true) }
    var picker by remember { mutableStateOf<String?>(null) }
    val inPip = activity.inPip.value
    LaunchedEffect(Unit) { vm.begin() }
    // Only offer picture-in-picture while a video is genuinely playing.
    LaunchedEffect(state) { activity.pipEligible.value = (state as? PlaybackState.Active)?.playing == true }
    DisposableEffect(Unit) { onDispose { activity.pipEligible.value = false } }
    val leave: () -> Unit = { scope.launch { vm.finish(); nav.popBackStack() } }
    BackHandler { leave() }

    Box(Modifier.fillMaxSize().background(Color.Black)) {
        AndroidView(factory = { ctx ->
            PlayerView(ctx).apply { useController = false; resizeMode = AspectRatioFrameLayout.RESIZE_MODE_FIT; player = vm.engine.player }
        }, update = { it.player = vm.engine.player }, modifier = Modifier.fillMaxSize().clickable { controls = !controls })

        when (val s = state) {
            PlaybackState.Idle, PlaybackState.Preparing -> CircularProgressIndicator(Modifier.align(Alignment.Center))
            is PlaybackState.Active -> if (s.buffering) CircularProgressIndicator(Modifier.align(Alignment.Center))
            PlaybackState.Ended -> EndedPanel(next, { next?.let { nav.navigate(Routes.player(it, null)) { popUpTo(Routes.player(id, null)) { inclusive = true } } } }, leave, Modifier.align(Alignment.Center))
            is PlaybackState.Failed -> FailurePanel(s.message, s.canRetry, vm::retry, leave, Modifier.align(Alignment.Center))
            is PlaybackState.SwitchOffer -> AlertDialog(
                onDismissRequest = leave, title = { Text("Play another copy?") },
                text = { Text("This copy stopped working. ${s.plan.alternatives.size} other cop${if (s.plan.alternatives.size == 1) "y is" else "ies are"} available and will continue from ${formatTime((s.resumeAtSeconds * 1000).toLong())}.") },
                confirmButton = { Column { s.plan.alternatives.forEachIndexed { i, a -> TextButton({ vm.switchTo(a) }) { Text(if (a.local) "This Home · copy ${i + 1}" else "${a.home.ifBlank { "Another Home" }} · copy ${i + 1}") } } } },
                dismissButton = { TextButton(leave) { Text("Stop") } })
        }

        if (controls && !inPip && state is PlaybackState.Active) {
            val a = state as PlaybackState.Active
            Column(Modifier.fillMaxSize().background(Color(0x66000000)).statusBarsPadding().navigationBarsPadding(), verticalArrangement = Arrangement.SpaceBetween) {
                Row(Modifier.fillMaxWidth().padding(8.dp), verticalAlignment = Alignment.CenterVertically) {
                    IconButton(leave, Modifier.sizeIn(minWidth = HelixA11y.MinTouchTargetDp.dp, minHeight = HelixA11y.MinTouchTargetDp.dp)) { Icon(Icons.AutoMirrored.Filled.ArrowBack, "Back", tint = Color.White) }
                    Text(title ?: "", color = Color.White, style = MaterialTheme.typography.titleMedium, modifier = Modifier.weight(1f))
                    if (vm.audioTracks.size > 1) TextButton({ picker = "audio" }) { Text("Audio", color = Color.White) }
                    if (vm.subtitleTracks.isNotEmpty()) TextButton({ picker = "subs" }) { Text("Subtitles", color = Color.White) }
                }
                Row(Modifier.align(Alignment.CenterHorizontally), horizontalArrangement = Arrangement.spacedBy(24.dp), verticalAlignment = Alignment.CenterVertically) {
                    IconButton({ vm.seekBy(-10_000) }, Modifier.size(56.dp)) { Icon(Icons.Filled.Replay10, "Back 10 seconds", tint = Color.White, modifier = Modifier.size(36.dp)) }
                    IconButton({ vm.playPause() }, Modifier.size(72.dp)) { Icon(if (a.playing) Icons.Filled.Pause else Icons.Filled.PlayArrow, if (a.playing) "Pause" else "Play", tint = Color.White, modifier = Modifier.size(56.dp)) }
                    IconButton({ vm.seekBy(30_000) }, Modifier.size(56.dp)) { Icon(Icons.Filled.Forward30, "Forward 30 seconds", tint = Color.White, modifier = Modifier.size(36.dp)) }
                }
                Column(Modifier.padding(16.dp)) {
                    var drag by remember { mutableStateOf<Float?>(null) }
                    val dur = a.durationMs.coerceAtLeast(1)
                    Slider(value = drag ?: (pos.toFloat() / dur).coerceIn(0f, 1f), onValueChange = { drag = it }, onValueChangeFinished = { drag?.let { vm.seekTo((it * dur).toLong()) }; drag = null })
                    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                        Text(formatTime(pos), color = Color.White, style = MaterialTheme.typography.bodySmall)
                        Text(formatTime(a.durationMs), color = Color.White, style = MaterialTheme.typography.bodySmall)
                    }
                }
            }
        }
    }
    val other by vm.conflict.collectAsState()
    other?.let { o ->
        AlertDialog(onDismissRequest = {}, title = { Text("Watched on another device") },
            text = { Text("This title is now at ${formatTime((o.position_seconds * 1000).toLong())} on another device. Which place do you want to keep?") },
            confirmButton = { TextButton({ vm.adoptOtherDevice() }) { Text("Jump to ${formatTime((o.position_seconds * 1000).toLong())}") } },
            dismissButton = { TextButton({ vm.keepThisDevice() }) { Text("Keep my place") } })
    }
    if (picker == "audio") TrackDialog("Audio", vm.audioTracks, null, { vm.selectAudio(it.typeIndex); picker = null }, { picker = null })
    if (picker == "subs") TrackDialog("Subtitles", vm.subtitleTracks, "Off", { vm.selectSubtitle(it); picker = null }, { picker = null }, onOff = { vm.selectSubtitle(null); picker = null })
}

@Composable
private fun TrackDialog(title: String, tracks: List<TrackOption>, offLabel: String?, onPick: (TrackOption) -> Unit, onDismiss: () -> Unit, onOff: (() -> Unit)? = null) {
    AlertDialog(onDismissRequest = onDismiss, title = { Text(title) }, confirmButton = { TextButton(onDismiss) { Text("Close") } }, text = {
        Column {
            if (offLabel != null && onOff != null) TextButton(onOff) { Text(offLabel) }
            tracks.forEach { t ->
                val note = when { t.burnIn -> " (burned in, restarts stream)"; !t.deliverable -> " (unavailable)"; else -> "" }
                TextButton({ onPick(t) }, enabled = t.deliverable || t.burnIn) { Text((t.label.ifBlank { t.language ?: "Track ${t.typeIndex + 1}" }) + note) }
            }
        }
    })
}

@Composable
private fun FailurePanel(message: String, canRetry: Boolean, retry: () -> Unit, leave: () -> Unit, modifier: Modifier) {
    Column(modifier.padding(24.dp), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Text("Can't play this", style = MaterialTheme.typography.titleLarge, color = Color.White)
        Text(message, color = Color.White)
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            if (canRetry) Button({ retry() }) { Text("Try again") }
            OutlinedButton(leave) { Text("Go back") }
        }
    }
}

@Composable
private fun EndedPanel(next: String?, playNext: () -> Unit, leave: () -> Unit, modifier: Modifier) {
    Column(modifier.padding(24.dp), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(12.dp)) {
        if (next != null) Button(playNext) { Text("Play next episode") }
        OutlinedButton(leave) { Text("Back to details") }
    }
}
