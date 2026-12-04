package app.helix.cinema.tv

import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.helix.cinema.*

/*
 * Television kit. All sizes are in 1920x1080 design pixels: TvApp swaps LocalDensity so 1.dp == 1 design px on any
 * television, which keeps the layout identical to the prototype at 720p, 1080p and 4K.
 * Focus: a 4px light outline offset 6px, a 1.06 scale and (for tiles) a bright Thread bar under the tile. Never colour alone.
 */
fun tvText(size: Int, weight: FontWeight = FontWeight.Normal, color: Color = Cos.Text) = TextStyle(fontFamily = Hanken, fontWeight = weight, fontSize = size.sp, color = color, lineHeight = (size * 1.35f).sp)
fun tvDisplay(size: Int) = TextStyle(fontFamily = Hanken, fontWeight = FontWeight.Light, fontSize = size.sp, lineHeight = (size * 0.98f).sp, letterSpacing = (-0.03f * size).sp, color = Cos.Text)
fun tvLabel(size: Int = 22, color: Color = Cos.Muted) = TextStyle(fontFamily = Hanken, fontWeight = FontWeight.SemiBold, fontSize = size.sp, letterSpacing = (0.12f * size).sp, color = color)

/** Focusable surface with the Cinema OS focus treatment. */
@Composable
fun Modifier.tvFocusable(onClick: () -> Unit, onFocus: (Boolean) -> Unit = {}, scale: Float = 1.06f, ring: Boolean = true, role: Role = Role.Button, radius: Int = 4): Modifier {
    var focused by remember { mutableStateOf(false) }
    val sc by animateFloatAsState(if (focused) scale else 1f, tween(120), label = "tvScale")
    return this
        .onFocusChanged { focused = it.isFocused; onFocus(it.isFocused) }
        .graphicsLayer { scaleX = sc; scaleY = sc }
        .drawBehind { if (focused && ring) drawRoundRect(Cos.Text, Offset(-6.dp.toPx() - 2.dp.toPx(), -6.dp.toPx() - 2.dp.toPx()), Size(size.width + 16.dp.toPx(), size.height + 16.dp.toPx()), CornerRadius((radius + 6).dp.toPx()), style = Stroke(4.dp.toPx())) }
        .clickable(interactionSource = remember { MutableInteractionSource() }, indication = null, role = role, onClick = onClick)
}

enum class TvKeyKind { Default, Primary, Attn }

@Composable
fun TvButton(label: String, onClick: () -> Unit, modifier: Modifier = Modifier, kind: TvKeyKind = TvKeyKind.Default, height: Int = 80, hPad: Int = 36, fontSize: Int = 28, onFocus: (Boolean) -> Unit = {}) {
    val bg = when (kind) { TvKeyKind.Primary -> Cos.Accent; TvKeyKind.Attn -> Cos.Attn; else -> Color(0x99050506) }
    val fg = if (kind == TvKeyKind.Default) Cos.Text else Cos.OnAccent
    Box(modifier.height(height.dp).background(bg, RoundedCornerShape(4.dp)).then(if (kind == TvKeyKind.Default) Modifier.drawBehind { drawRoundRect(Cos.Line, cornerRadius = CornerRadius(4.dp.toPx()), style = Stroke(2.dp.toPx())) } else Modifier)
        .tvFocusable(onClick, onFocus).padding(horizontal = hPad.dp), contentAlignment = Alignment.Center) {
        CosText(label, tvText(fontSize, if (kind == TvKeyKind.Default) FontWeight.SemiBold else FontWeight.Bold, fg), maxLines = 1)
    }
}

/** The 4px Thread bar under a tile: bright accent when focused. */
@Composable fun TvBar(focused: Boolean, modifier: Modifier = Modifier) =
    Box(modifier.fillMaxWidth().padding(top = 14.dp).height(4.dp).background(if (focused) Cos.Accent else Color(0x1FFFFFFF)))

@Composable
fun TvLandscapeTile(t: CinemaTitle, p: Progress?, width: Int, height: Int, onFocus: () -> Unit, onClick: () -> Unit, modifier: Modifier = Modifier, caption: String? = null, title: String? = null) {
    var focused by remember { mutableStateOf(false) }
    Column(modifier.width(width.dp)) {
        Box(Modifier.fillMaxWidth().height(height.dp).tvFocusable(onClick, { focused = it; if (it) onFocus() }).background(tint(t.hue), RoundedCornerShape(4.dp)).androidClip()) {
            ArtImage(t.art.thumb, Modifier.fillMaxSize(), decodeWidth = 640)
            if (p != null && p.fraction < 1f) Box(Modifier.align(Alignment.BottomStart).fillMaxWidth().height(6.dp).background(Color(0x99000000))) { Box(Modifier.fillMaxHeight().fillMaxWidth(p.fraction).background(Cos.Accent)) }
        }
        TvBar(focused)
        CosText(title ?: t.title, tvText(24, FontWeight.SemiBold), Modifier.padding(top = 12.dp), maxLines = 1)
        CosText(caption ?: if (p != null && p.state != ThreadState.Watched) (p.episode?.let { "S${it.first} E${it.second} · " } ?: "") + "${p.minutesLeft} min left" else facts(t.yearLabel(), t.genre), tvText(20, color = Cos.Muted), maxLines = 1)
    }
}

@Composable
fun TvPosterTile(t: CinemaTitle, p: Progress?, onFocus: () -> Unit, onClick: () -> Unit, modifier: Modifier = Modifier, width: Int = 240, height: Int = 360) {
    var focused by remember { mutableStateOf(false) }
    Column(modifier.width(width.dp)) {
        Box(Modifier.fillMaxWidth().height(height.dp).tvFocusable(onClick, { focused = it; if (it) onFocus() }).background(tint(t.hue), RoundedCornerShape(4.dp)).androidClip()) {
            if (t.art.poster != null) ArtImage(t.art.poster, Modifier.fillMaxSize(), decodeWidth = 520)
            else Box(Modifier.fillMaxSize().padding(16.dp), contentAlignment = Alignment.BottomStart) { CosText(t.title, tvText(28, FontWeight.SemiBold)) }
            if (p != null && p.fraction < 1f) Box(Modifier.align(Alignment.BottomStart).fillMaxWidth().height(6.dp).background(Color(0x99000000))) { Box(Modifier.fillMaxHeight().fillMaxWidth(p.fraction).background(Cos.Accent)) }
        }
        TvBar(focused)
        CosText(t.title, tvText(24, FontWeight.SemiBold), Modifier.padding(top = 12.dp), maxLines = 1)
        CosText(facts(t.yearLabel(), t.genre), tvText(20, color = Cos.Muted), maxLines = 1)
    }
}

private fun Modifier.androidClip() = this.then(Modifier.graphicsLayer { clip = true; shape = RoundedCornerShape(4.dp) })
