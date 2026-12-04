package app.helix.cinema

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.DownloadForOffline
import androidx.compose.material.icons.outlined.FileDownload
import androidx.compose.foundation.Image
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp

fun tint(hue: Float, l: Float = .24f) = atmos(hue, l, .045f, 1f)

/** A facts line from only the parts that are known: a Home may not know a year, genre or length, and nothing is invented. */
fun facts(vararg parts: String?): String = parts.filter { !it.isNullOrBlank() }.joinToString(" · ")
fun CinemaTitle.yearLabel(): String? = year.takeIf { it > 0 }?.toString()
/** Episodes for a series once its seasons are loaded, the running time for a film once it is known. */
fun CinemaTitle.lengthLabel(): String? = if (kind == TitleKind.Series) seasons.sumOf { it.size }.takeIf { it > 0 }?.let { "$it episodes" } else runtimeMin.takeIf { it > 0 }?.let { runLabel(it) }

fun runLabel(min: Int, series: Boolean = false, seasons: Int = 0): String =
    if (series) "$seasons episodes".let { it } else if (min >= 60) "${min / 60} h ${min % 60} min" else "$min min"

/** A glyph in the Cinema OS vocabulary (Material vectors are used for glyph shapes only). */
@Composable fun Glyph(icon: androidx.compose.ui.graphics.vector.ImageVector, size: Dp = 20.dp, tint: Color = Cos.Text, modifier: Modifier = Modifier) =
    Image(icon, null, modifier.size(size), colorFilter = androidx.compose.ui.graphics.ColorFilter.tint(tint))

@Composable
fun OnDeviceBadge(modifier: Modifier = Modifier, size: Dp = 20.dp) =
    Box(modifier.size(size).background(Color(0xBF000000), RoundedCornerShape(2.dp)), contentAlignment = Alignment.Center) {
        Glyph(Icons.Outlined.FileDownload, size * .66f, Cos.Accent)
    }

/** 16:9 title tile with Thread strip and on-device badge. */
@Composable
fun LandscapeTile(t: CinemaTitle, width: Dp, p: Progress?, onDevice: Boolean, onClick: () -> Unit, modifier: Modifier = Modifier, caption: String? = null) {
    Column(modifier.width(width).clickable(role = Role.Button, onClick = onClick)) {
        Box(Modifier.fillMaxWidth().aspectRatio(16f / 9f).clip(RoundedCornerShape(2.dp)).background(tint(t.hue))) {
            ArtImage(t.art.thumb, Modifier.fillMaxSize(), decodeWidth = 480)
            if (p != null && p.fraction < 1f) Box(Modifier.align(Alignment.BottomStart).fillMaxWidth().height(3.dp).background(Color(0x99000000))) { Box(Modifier.fillMaxHeight().fillMaxWidth(p.fraction).background(Cos.Accent)) }
            if (onDevice) OnDeviceBadge(Modifier.align(Alignment.TopEnd).padding(6.dp))
        }
        CosText(t.title, CosType.body(13, Cos.Text, FontWeight.SemiBold), Modifier.padding(top = 8.dp), maxLines = 1)
        CosText(caption ?: if (p != null && p.state != ThreadState.Watched) (p.episode?.let { "S${it.first} E${it.second} · " } ?: "") + "${p.minutesLeft} min left" else facts(t.yearLabel(), t.genre), CosType.body(12, Cos.Muted), Modifier.padding(top = 2.dp), maxLines = 1)
    }
}

/** 2:3 poster tile. Titles without a poster get the typographic tile (never a stretched backdrop). */
@Composable
fun PosterTile(t: CinemaTitle, p: Progress?, onDevice: Boolean, onClick: () -> Unit, modifier: Modifier = Modifier, dim: Boolean = false) {
    Column(modifier.clickable(role = Role.Button, onClick = onClick).then(if (dim) Modifier.background(Color.Transparent) else Modifier)) {
        Box(Modifier.fillMaxWidth().aspectRatio(2f / 3f).clip(RoundedCornerShape(2.dp)).background(tint(t.hue))) {
            if (t.art.poster != null) ArtImage(t.art.poster, Modifier.fillMaxSize(), decodeWidth = 360)
            else Box(Modifier.fillMaxSize().padding(8.dp), contentAlignment = Alignment.BottomStart) { CosText(t.title, CosType.body(13, Cos.Text, FontWeight.Medium)) }
            if (p != null && p.fraction < 1f) Box(Modifier.align(Alignment.BottomStart).fillMaxWidth().height(3.dp).background(Color(0x99000000))) { Box(Modifier.fillMaxHeight().fillMaxWidth(p.fraction).background(Cos.Accent)) }
            if (onDevice) OnDeviceBadge(Modifier.align(Alignment.TopEnd).padding(5.dp))
        }
        CosText(t.title, CosType.body(13, Cos.Text, FontWeight.SemiBold), Modifier.padding(top = 8.dp), maxLines = 1)
    }
}

@Composable fun SectionLabel(text: String, modifier: Modifier = Modifier, count: String? = null) =
    Row(modifier.fillMaxWidth().padding(horizontal = 20.dp), verticalAlignment = Alignment.Bottom) {
        androidx.compose.foundation.text.BasicText(text.uppercase(), Modifier.weight(1f), CosType.label.copy(letterSpacing = 1.2.sp))
        if (count != null) CosText(count, CosType.body(11, Cos.Dim, FontWeight.Medium))
    }
