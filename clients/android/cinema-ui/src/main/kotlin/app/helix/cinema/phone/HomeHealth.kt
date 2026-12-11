package app.helix.cinema.phone

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.helix.cinema.*

/**
 * Home health: read-only on the phone and tablet, for administrators. What each line says comes from the Home. Acknowledging, snoozing, running
 * a check and every maintenance action stay in Helix Control on the web, and this screen says so rather than offering a button that cannot work.
 */
@Composable
fun HomeHealthScreen(wide: Boolean) {
    val s = LocalSource.current
    val result by produceState<Intel<HomeHealth>?>(null, s) { value = s.administration.health() }
    Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(top = LocalTopInset.current + 8.dp).padding(horizontal = 20.dp).padding(bottom = 28.dp).widthIn(max = if (wide) 960.dp else 640.dp)) {
        BackKey(Modifier.offset(x = (-8).dp), 44)
        Label("Helix Control · read only", Modifier.padding(top = 6.dp))
        ScreenTitle("Home health", Modifier.padding(top = 4.dp))
        when (val r = result) {
            null -> CosText("Reading…", CosType.body(14, Cos.Muted), Modifier.padding(top = 16.dp))
            is Intel.Off -> Unavailable("Not available here", r.why, Modifier.padding(top = 16.dp))
            is Intel.Failed -> Unavailable("Couldn’t read your Home’s health", r.why, Modifier.padding(top = 16.dp))
            is Intel.Ok -> Content(r.value)
        }
    }
}

@Composable
private fun Content(h: HomeHealth) {
    val tone = when (h.level) { HealthLevel.Ok -> Cos.Remote; HealthLevel.Action, HealthLevel.Attention, HealthLevel.Unverified -> Cos.Attn; HealthLevel.Unknown -> Cos.Muted }
    CosText(h.headline, CosType.body(16, tone, FontWeight.SemiBold).copy(lineHeight = 22.sp), Modifier.padding(top = 14.dp))
    CosText((h.lastChecked?.let { "Last checked $it. " } ?: "No check has completed. ") + h.counts, CosType.body(13, Cos.Muted).copy(lineHeight = 19.sp), Modifier.padding(top = 6.dp))
    CosText("To acknowledge, snooze, run a check or fix anything, open Helix Control on the web. This app only shows what the Home reports.", CosType.body(12, Cos.Dim).copy(lineHeight = 18.sp), Modifier.padding(top = 6.dp))
    Label("Needs a look", Modifier.padding(top = 22.dp, bottom = 6.dp)); HRule()
    if (h.findings.isEmpty()) CosText(if (h.level == HealthLevel.Unknown) "Nothing is known yet, because no check has run." else "Nothing is open.", CosType.body(13, Cos.Muted), Modifier.padding(vertical = 10.dp))
    h.findings.forEach { f ->
        Column(Modifier.fillMaxWidth().padding(vertical = 12.dp)) {
            Label(f.severityLabel + (if (f.acknowledged) " · SEEN" else "") + (if (f.snoozed) " · SNOOZED" else "") + (if (f.lastKnownOnly) " · LAST KNOWN" else ""), color = if (f.severity == "action") Cos.Attn else Cos.Muted)
            CosText(f.title, CosType.body(15, Cos.Text, FontWeight.SemiBold), Modifier.padding(top = 4.dp))
            if (f.subject.isNotBlank()) CosText(f.subject, CosType.body(12, Cos.Muted), Modifier.padding(top = 2.dp))
            CosText(f.explanation, CosType.body(13, Cos.Muted).copy(lineHeight = 19.sp), Modifier.padding(top = 6.dp))
            f.uncertainty.forEach { CosText(it, CosType.body(12, Cos.Dim).copy(lineHeight = 18.sp), Modifier.padding(top = 4.dp)) }
            f.guidance.forEach { CosText(it, CosType.body(12, Cos.Muted).copy(lineHeight = 18.sp), Modifier.padding(top = 4.dp)) }
        }; HRule()
    }
    if (h.checks.isNotEmpty()) {
        Label("What each check reported", Modifier.padding(top = 22.dp, bottom = 6.dp)); HRule()
        h.checks.forEach { c ->
            Row(Modifier.fillMaxWidth().padding(vertical = 10.dp), horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                CosText(c.name, CosType.body(13, Cos.Muted), Modifier.weight(1f)); CosText(c.result, CosType.body(13, Cos.Text), Modifier.weight(1.3f))
            }; HRule()
        }
    }
}
