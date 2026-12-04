package app.helix.cinema.demo

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import app.helix.cinema.*

/*
 * DEMONSTRATION PLATFORM for design review (debug builds only). Every behaviour here is simulated: no Helix server is
 * contacted, nothing is played, downloaded or connected. Production implementations live in :cinema-helix.
 * Review entry (Launch, Connect, Sign in) runs without an account: those screens then only navigate.
 */

/** Screening review: a demonstration clock over the title's still frame, labelled as simulated. */
class DemoScreening(private val source: CinemaSource, var fail: Boolean = false) : CinemaScreening {
    @Composable
    override fun session(playId: String, titleId: String, startSeconds: Double?): ScreeningSession {
        val svc = LocalCinemaServices.current
        val s = remember(playId) { Session(source, titleId, fail, startSeconds) }
        LaunchedEffect(s, s.playing, s.failed) { while (s.playing && !s.failed && s.pos < s.total) { svc.playbackTick(); s.pos++ } }
        return s
    }

    private class Session(private val source: CinemaSource, titleId: String, fail: Boolean, start: Double?) : ScreeningSession {
        val t = source.title(titleId)
        val total = maxOf(60, (t?.runtimeMin ?: 1) * 60)
        var pos by mutableIntStateOf(start?.toInt() ?: ((source.progress(titleId)?.fraction ?: 0f) * total).toInt())
        var playing by mutableStateOf(!fail)
        var failed by mutableStateOf(fail)
        private var audioSel by mutableStateOf("a0"); private var subSel by mutableStateOf<String?>(null); private var qSel by mutableStateOf("auto")
        override val phase: ScreeningPhase get() = if (failed) ScreeningPhase.SwitchOffer("Your Home stopped answering at ${clockOf(pos)}.", "A copy of the same cut is available from Okafor Home. Your place is kept.", listOf("Keep waiting", "Continue from Okafor Home")) else ScreeningPhase.Active(playing, false)
        override val positionMs get() = pos * 1000L
        override val durationMs get() = total * 1000L
        override val title: String? get() = null
        override val sourceLabel = "This Home"
        override val offline = false
        override val audio get() = listOf(TrackChoice("a0", t?.audio ?: "Original", audioSel == "a0"), TrackChoice("a1", "Commentary · Stereo", audioSel == "a1"))
        override val subtitles get() = listOf(TrackChoice("en", "English", subSel == "en"), TrackChoice("sdh", "English (SDH)", subSel == "sdh"))
        override val qualities get() = listOf("auto" to "Auto", "orig" to "Original · ${t?.quality}", "high" to "High · 1080p", "bal" to "Balanced · 720p").map { TrackChoice(it.first, it.second, qSel == it.first) }
        override val conflictAtMs: Long? = null
        override val nextPlayId: String? = null
        override val badge = "PLAYBACK SIMULATED"
        override fun begin() {}
        override fun playPause() { playing = !playing }
        override fun seekTo(ms: Long) { pos = (ms / 1000).toInt().coerceIn(0, total) }
        override fun seekBy(deltaMs: Long) = seekTo(pos * 1000L + deltaMs)
        override fun selectAudio(id: String) { audioSel = id }
        override fun selectSubtitle(id: String?) { subSel = id }
        override fun selectQuality(id: String) { qSel = id }
        override fun retry() { failed = false; playing = true }
        override fun switchTo(index: Int) { failed = false; playing = true }
        override fun adoptOther() {}
        override fun keepMine() {}
        override suspend fun finish() {}
        @Composable override fun Surface(modifier: Modifier) { Box(modifier.background(tint(t?.hue ?: 0f))) { Stage(t, Modifier.fillMaxSize(), cardTop = androidx.compose.ui.unit.Dp(70f), cardWidthFraction = .5f) } }
    }
}

internal fun clockOf(sec: Int): String { val h = sec / 3600; val m = sec % 3600 / 60; val s = sec % 60; return if (h > 0) "%d:%02d:%02d".format(h, m, s) else "%d:%02d".format(m, s) }
