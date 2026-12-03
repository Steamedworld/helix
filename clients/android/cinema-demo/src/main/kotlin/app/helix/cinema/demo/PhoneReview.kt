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
fun PhoneReviewOverlay(nav: PhoneNav, source: CinemaSource) {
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
            (listOf(
                "Launch" to PhoneRoute.Launch, "Connect, sign in, member" to PhoneRoute.Connect, "Ambient" to PhoneRoute.Ambient, "Explore and search" to PhoneRoute.Explore(), "Library and collections" to PhoneRoute.Library(),
                "Series detail and episodes" to PhoneRoute.Detail("harbour"), "Quality sheet" to PhoneRoute.Detail("glasshouse", "quality"), "Play on TV sheet" to PhoneRoute.Detail("perihelion", "connect"),
                "Downloads" to PhoneRoute.Downloads(), "Progress conflict" to PhoneRoute.Downloads(conflict = true), "Downloads: Home unreachable" to PhoneRoute.Downloads(scenario = "unreachable"), "Downloads: waiting" to PhoneRoute.Downloads(scenario = "waiting"), "Downloads: preparing" to PhoneRoute.Downloads(scenario = "preparing"), "Downloads: downloading" to PhoneRoute.Downloads(scenario = "downloading"), "Downloads: paused" to PhoneRoute.Downloads(scenario = "paused"), "Downloads: available" to PhoneRoute.Downloads(scenario = "available"), "Downloads: lease expiring" to PhoneRoute.Downloads(scenario = "expiring"), "Downloads: failed" to PhoneRoute.Downloads(scenario = "failed"), "Screening" to PhoneRoute.Player("nightbus"), "Source interruption" to PhoneRoute.Player("nightbus", fail = true),
                "Helix Connect remote" to PhoneRoute.Remote("nightbus"), "You" to PhoneRoute.You, "Helix Connect" to PhoneRoute.Devices, "Trusted Homes" to PhoneRoute.TrustedHomes, "Settings" to PhoneRoute.Settings,
            ) + (if (source.title("tidewater") != null) listOf("Multi-season Inspector" to PhoneRoute.Library("series", "tidewater")) else emptyList())).forEach { (l, r) -> Box(Modifier.fillMaxWidth().heightIn(min = 40.dp).clickable { nav.top(r); open = false }.padding(vertical = 8.dp), contentAlignment = Alignment.CenterStart) { CosText(l, CosType.body(13, Cos.Text, FontWeight.Medium)) } }
            Label("Simulate", Modifier.padding(top = 10.dp, bottom = 6.dp))
            Key(if (nav.online) "Go offline" else "Go online", { nav.online = !nav.online }, Modifier.fillMaxWidth(), height = 44.dp, textSize = 13)
        }
    }
}
