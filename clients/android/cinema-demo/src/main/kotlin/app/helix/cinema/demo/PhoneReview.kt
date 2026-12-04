package app.helix.cinema.demo

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.helix.cinema.*
import app.helix.cinema.phone.*

/**
 * Design-review overlay for debug builds: labels the build as demonstration, jumps to journeys and simulates
 * offline. It is not part of the product UI and is only reachable from the debug demo activities.
 */
@Composable
fun PhoneReviewOverlay(nav: PhoneNav, source: CinemaSource, platform: DemoPlatform) {
    var open by remember { mutableStateOf(false) }
    // The player screens carry their own "PLAYBACK SIMULATED" label, so the chip steps aside there instead of covering it.
    if (nav.current is PhoneRoute.Player || nav.current is PhoneRoute.Remote) return
    BoxWithConstraints(Modifier.fillMaxSize()) {
        val insets = WindowInsets.safeDrawing.asPaddingValues()
        val menuMax = (maxHeight - insets.calculateTopPadding() - insets.calculateBottomPadding() - 48.dp).coerceAtLeast(160.dp)
        Row(Modifier.align(Alignment.TopEnd).statusBarsPadding().padding(end = 8.dp, top = 4.dp).background(Color(0xCC050506), RoundedCornerShape(2.dp)).border(1.dp, Cos.AttnLine, RoundedCornerShape(2.dp))
            .clickable { open = !open }.padding(horizontal = 8.dp, vertical = 6.dp)) {
            CosText("DEMO · SIMULATED", CosType.label.copy(color = Cos.Attn, fontSize = 9.sp, letterSpacing = .8.sp))
        }
        if (open) Column(Modifier.align(Alignment.TopEnd).statusBarsPadding().padding(top = 36.dp, end = 8.dp).width(280.dp).heightIn(max = menuMax).background(Cos.Panel, RoundedCornerShape(3.dp)).border(1.dp, Cos.Line, RoundedCornerShape(3.dp)).verticalScroll(rememberScrollState()).padding(12.dp)) {
            CosText(source.label, CosType.body(11, Cos.Attn, FontWeight.Medium))
            CosText("Playback, downloads and connections here are simulated. Nothing contacts a Helix server.", CosType.body(11, Cos.Muted), Modifier.padding(top = 4.dp, bottom = 8.dp))
            Label("Journeys", Modifier.padding(bottom = 4.dp))
            data class J(val label: String, val route: PhoneRoute, val prep: () -> Unit = { platform.downloads(); platform.screening.fail = false })
            (listOf(
                J("Launch", PhoneRoute.Launch), J("Connect, sign in, member", PhoneRoute.Connect), J("Ambient", PhoneRoute.Ambient), J("Explore and search", PhoneRoute.Explore()), J("Library and collections", PhoneRoute.Library()),
                J("Series detail and episodes", PhoneRoute.Detail("harbour")), J("Quality sheet", PhoneRoute.Detail("glasshouse", "quality")), J("Play on TV sheet", PhoneRoute.Detail("perihelion", "connect")),
                J("Downloads", PhoneRoute.Downloads), J("Progress conflict", PhoneRoute.Downloads) { platform.downloads(conflict = true) },
            ) + listOf("unreachable" to "Home unreachable", "waiting" to "waiting", "preparing" to "preparing", "downloading" to "downloading", "paused" to "paused", "available" to "available", "expiring" to "lease expiring", "failed" to "failed").map { (k, l) -> J("Downloads: $l", PhoneRoute.Downloads) { platform.downloads(k) } } + listOf(
                J("Screening", PhoneRoute.Player("nightbus")), J("Source interruption", PhoneRoute.Player("nightbus")) { platform.screening.fail = true },
                J("Helix Connect remote", PhoneRoute.Remote("nightbus")), J("You", PhoneRoute.You), J("Helix Connect", PhoneRoute.Devices), J("Trusted Homes", PhoneRoute.TrustedHomes), J("Settings", PhoneRoute.Settings),
            ) + (if (source.title("tidewater") != null) listOf(J("Multi-season Inspector", PhoneRoute.Library("series", "tidewater"))) else emptyList())).forEach { j -> Box(Modifier.fillMaxWidth().heightIn(min = 40.dp).clickable { j.prep(); nav.top(j.route); open = false }.padding(vertical = 8.dp), contentAlignment = Alignment.CenterStart) { CosText(j.label, CosType.body(13, Cos.Text, FontWeight.Medium)) } }
            Label("Simulate", Modifier.padding(top = 10.dp, bottom = 6.dp))
            Key(if (platform.online) "Go offline" else "Go online", { platform.goOnline(!platform.online) }, Modifier.fillMaxWidth(), height = 44.dp, textSize = 13)
        }
    }
}
