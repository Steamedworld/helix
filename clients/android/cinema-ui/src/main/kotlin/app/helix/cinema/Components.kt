package app.helix.cinema

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicText
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.blur
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.PathEffect
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.progressBarRangeInfo
import androidx.compose.ui.semantics.ProgressBarRangeInfo
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp

/** Per-title atmosphere tint: OKLCH-like hue lit from the title, never applied to text. */
fun atmos(hue: Float, l: Float, c: Float, a: Float): Color {
    // OKLCH -> sRGB
    val h = Math.toRadians(hue.toDouble()); val aa = c * Math.cos(h); val bb = c * Math.sin(h)
    val l_ = l + 0.3963377774 * aa + 0.2158037573 * bb; val m_ = l - 0.1055613458 * aa - 0.0638541728 * bb; val s_ = l - 0.0894841775 * aa - 1.2914855480 * bb
    val L = l_ * l_ * l_; val M = m_ * m_ * m_; val S = s_ * s_ * s_
    fun g(x: Double): Float { val v = x.coerceIn(0.0, 1.0); return (if (v <= 0.0031308) 12.92 * v else 1.055 * Math.pow(v, 1 / 2.4) - 0.055).toFloat() }
    return Color(g(4.0767416621 * L - 3.3077115913 * M + 0.2309699292 * S), g(-1.2684380046 * L + 2.6097574011 * M - 0.3413193965 * S), g(-0.0041960863 * L - 0.7034186147 * M + 1.7076147010 * S), a)
}

@Composable
fun CosText(text: String, style: TextStyle, modifier: Modifier = Modifier, maxLines: Int = Int.MAX_VALUE, color: Color = Color.Unspecified) =
    BasicText(text, modifier, if (color == Color.Unspecified) style else style.copy(color = color), maxLines = maxLines, overflow = TextOverflow.Ellipsis)

@Composable fun Label(text: String, modifier: Modifier = Modifier, color: Color = Cos.Muted) = CosText(text.uppercase(), CosType.label, modifier, color = color)

/** The Thread mark: 52x40 grid, stem + thread + trailing time + accent playhead. */
@Composable
fun ThreadMark(scale: Float = 1f, modifier: Modifier = Modifier) {
    Canvas(modifier.size((52 * scale).dp, (40 * scale).dp)) {
        val u = scale * density
        drawRect(Cos.Text, Offset(0f, 6 * u), Size(5 * u, 27 * u))
        drawRect(Cos.Text, Offset(0f, 19 * u), Size(31 * u, 3 * u))
        drawRect(Cos.Text.copy(alpha = .32f), Offset(31 * u, 19 * u), Size(size.width - 31 * u, 3 * u))
        drawRect(Cos.Accent, Offset(31 * u, 0f), Size(5 * u, size.height))
    }
}

@Composable fun Wordmark(sizeSp: Int = 20, modifier: Modifier = Modifier) =
    BasicText("HELIX", modifier, TextStyle(fontFamily = Hanken, fontWeight = androidx.compose.ui.text.font.FontWeight.Medium, fontSize = androidx.compose.ui.unit.TextUnit(sizeSp.toFloat(), androidx.compose.ui.unit.TextUnitType.Sp), letterSpacing = androidx.compose.ui.unit.TextUnit(sizeSp * 0.42f, androidx.compose.ui.unit.TextUnitType.Sp), color = Cos.Text))

/** One progress element everywhere; exposes value text for assistive tech. */
@Composable
fun Thread(fraction: Float, state: ThreadState = ThreadState.Saved, modifier: Modifier = Modifier, words: String? = null, secondFraction: Float? = null, large: Boolean = false, minutesLeft: Int? = null, showWords: Boolean = true) {
    val pct = (fraction * 100).toInt()
    val label = words ?: when (state) {
        ThreadState.Saved -> minutesLeft?.let { "$it min left" } ?: ""
        ThreadState.Waiting -> "Waiting to sync"
        ThreadState.TwoPlaces -> "Two places · you choose"
        ThreadState.Watched -> "Watched"
        ThreadState.OnDevice -> ""
    }
    val hollow = state == ThreadState.OnDevice || state == ThreadState.Waiting
    val desc = "$pct percent" + (minutesLeft?.let { ", $it minutes left" } ?: "") + if (state != ThreadState.Saved) ", " + state.name else ""
    Row(modifier.semantics { contentDescription = desc; progressBarRangeInfo = ProgressBarRangeInfo(fraction, 0f..1f) }, verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
        val track = if (large) 4.dp else 2.dp; val headH = if (large) 20.dp else 10.dp
        Canvas(Modifier.weight(1f).height(headH)) {
            val th = track.toPx(); val cy = size.height / 2
            drawRect(Cos.TrackLine, Offset(0f, cy - th / 2), Size(size.width, th))
            val f = if (state == ThreadState.Watched) 1f else fraction.coerceIn(0f, 1f)
            val fillColor = if (state == ThreadState.Watched) Cos.Muted else Cos.Accent
            if (state == ThreadState.Waiting) {
                drawLine(Cos.Accent, Offset(0f, cy), Offset(size.width * f, cy), th, pathEffect = PathEffect.dashPathEffect(floatArrayOf(6.dp.toPx(), 4.dp.toPx())))
            } else drawRect(fillColor, Offset(0f, cy - th / 2), Size(size.width * f, th))
            if (state != ThreadState.Watched) {
                val x = size.width * f
                if (hollow) { val s = 10.dp.toPx(); drawRect(Cos.Bg, Offset(x - s / 2, cy - s / 2), Size(s, s)); drawRect(Cos.Accent, Offset(x - s / 2, cy - s / 2), Size(s, s), style = Stroke(2.dp.toPx())) }
                else drawRect(Cos.Accent, Offset(x - 1.dp.toPx(), cy - size.height / 2), Size(2.dp.toPx(), size.height))
                if (state == ThreadState.TwoPlaces && secondFraction != null) {
                    val s = 10.dp.toPx(); val x2 = size.width * secondFraction
                    drawRect(Cos.Bg, Offset(x2 - s / 2, cy - s / 2), Size(s, s)); drawRect(Cos.Attn, Offset(x2 - s / 2, cy - s / 2), Size(s, s), style = Stroke(2.dp.toPx()))
                }
            }
        }
        if (showWords && label.isNotEmpty()) CosText(label, CosType.body(11, Cos.Muted, androidx.compose.ui.text.font.FontWeight.Medium))
    }
}

enum class KeyVariant { Default, Primary, Attn, Text }

/** Squared, outlined Key. One primary per view. 48dp minimum touch target. */
@Composable
fun Key(label: String, onClick: () -> Unit, modifier: Modifier = Modifier, variant: KeyVariant = KeyVariant.Default, height: Dp = 48.dp, icon: (@Composable () -> Unit)? = null, enabled: Boolean = true, pressed: Boolean? = null, textSize: Int = 14) {
    val shape = RoundedCornerShape(Cos.RControl)
    val bg = when (variant) { KeyVariant.Primary -> Cos.Accent; KeyVariant.Attn -> Cos.Attn; KeyVariant.Text -> Color.Transparent; else -> if (pressed == true) Color(0x24FFFFFF) else Color(0x80050506) }
    val fg = when (variant) { KeyVariant.Primary, KeyVariant.Attn -> Cos.OnAccent; KeyVariant.Text -> Cos.Muted; else -> Cos.Text }
    Row(
        modifier.heightIn(min = height).clip(shape).background(bg, shape)
            .then(if (variant == KeyVariant.Default) Modifier.border(BorderStroke(1.dp, Cos.Line), shape) else Modifier)
            .alpha(if (enabled) 1f else .45f)
            .clickable(enabled = enabled, role = Role.Button, onClick = onClick)
            .padding(horizontal = 20.dp),
        verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp, Alignment.CenterHorizontally),
    ) {
        icon?.invoke()
        CosText(label, CosType.key.copy(fontSize = androidx.compose.ui.unit.TextUnit(textSize.toFloat(), androidx.compose.ui.unit.TextUnitType.Sp), fontWeight = if (variant == KeyVariant.Primary || variant == KeyVariant.Attn) androidx.compose.ui.text.font.FontWeight.Bold else androidx.compose.ui.text.font.FontWeight.SemiBold), color = fg, maxLines = 1)
    }
}

/**
 * The Stage: one persistent backdrop. Provisional art is never full-bleed: a blurred fill plus a sharp 16:9 card.
 * [cardTop]/[cardWidthFraction] position the card for the host layout.
 */
@Composable
fun Stage(title: CinemaTitle?, modifier: Modifier = Modifier, dim: Float = 0f, cardTop: Dp = 84.dp, cardWidthFraction: Float = .88f, cardAlign: Alignment.Horizontal = Alignment.CenterHorizontally, decodeWidth: Int = 1280) {
    Box(modifier.fillMaxSize().background(Cos.Bg)) {
        if (title != null) {
            val prov = title.art.framing == Framing.Provisional
            if (prov) {
                ArtImage(title.art.backdrop, Modifier.fillMaxSize().blur(40.dp).alpha(.7f), decodeWidth = 480)
                Box(Modifier.fillMaxSize().padding(top = cardTop).wrapContentHeight(Alignment.Top).wrapContentWidth(cardAlign)) {
                    ArtImage(title.art.backdrop, Modifier.fillMaxWidth(cardWidthFraction).aspectRatio(16f / 9f).clip(RoundedCornerShape(Cos.RPanel)), decodeWidth = decodeWidth)
                }
            } else ArtImage(title.art.backdrop, Modifier.fillMaxSize(), decodeWidth = decodeWidth)
            Box(Modifier.fillMaxSize().drawBehind {
                drawRect(Brush.radialGradient(listOf(atmos(title.hue, .46f, .12f, .5f), Color.Transparent), Offset(size.width * .68f, size.height * .28f), size.maxDimension * .6f))
            })
        }
        if (dim > 0f) Box(Modifier.fillMaxSize().background(Color.Black.copy(alpha = dim)))
    }
}

/** Hairline-framed panel on the Cinema OS panel colour. */
@Composable fun Panel(modifier: Modifier = Modifier, color: Color = Cos.Panel, content: @Composable ColumnScope.() -> Unit) =
    Column(modifier.background(color, RoundedCornerShape(Cos.RPanel)).border(1.dp, Cos.Line, RoundedCornerShape(Cos.RPanel)), content = content)

@Composable fun Modifier.noRipple(onClick: () -> Unit, role: Role = Role.Button) =
    clickable(remember { MutableInteractionSource() }, null, role = role, onClick = onClick)
