package app.helix.cinema

import androidx.compose.runtime.Immutable
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.Font
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp

/** Cinema OS VIII tokens (DESIGN_SYSTEM_VIII.md; section 10 wins). Mirrors packages/frontend/src/cinema/cinema.css. */
object Cos {
    val Bg = Color(0xFF050506)
    val Panel = Color(0xFF0D0D0F)
    val Inspector = Color(0xFF0A0A0C)
    val Fill = Color(0x12FFFFFF)        // .07
    val Line = Color(0x1AFFFFFF)        // .10
    val Text = Color(0xFFECEBE7)
    val Muted = Color(0xFFA3A09A)
    /** Design value #75726D is 4.3:1; raised to #8A8782 so small informative text meets WCAG AA 4.5:1. */
    val Dim = Color(0xFF8A8782)
    val Accent = Color(0xFFD9D1C1)
    val OnAccent = Color(0xFF07080A)
    val Ok = Color(0xFF7FD6A0)
    val Remote = Color(0xFF7FB8D6)
    val Attn = Color(0xFFF0B35E)
    val Bad = Color(0xFFE8806F)
    val AttnFill = Color(0x14F0B35E)
    val AttnLine = Color(0x80F0B35E)
    val AttnChip = Color(0x24F0B35E)
    val TrackLine = Color(0x3DFFFFFF)   // .24
    val RControl = 2.dp
    val RPanel = 3.dp
}

val Hanken = FontFamily(
    Font(R.font.hanken_grotesk_light, FontWeight.Light), Font(R.font.hanken_grotesk_regular, FontWeight.Normal),
    Font(R.font.hanken_grotesk_medium, FontWeight.Medium), Font(R.font.hanken_grotesk_semibold, FontWeight.SemiBold),
    Font(R.font.hanken_grotesk_bold, FontWeight.Bold),
)
val GeistMono = FontFamily(Font(R.font.geist_mono_regular, FontWeight.Normal), Font(R.font.geist_mono_medium, FontWeight.Medium))

@Immutable
object CosType {
    fun display(size: Int) = TextStyle(fontFamily = Hanken, fontWeight = FontWeight.Light, fontSize = size.sp, letterSpacing = (-0.03).em(size), lineHeight = (size * 0.98f).sp, color = Cos.Text)
    fun title(size: Int) = TextStyle(fontFamily = Hanken, fontWeight = FontWeight.Light, fontSize = size.sp, letterSpacing = (-0.03).em(size), color = Cos.Text)
    fun body(size: Int = 15, color: Color = Cos.Text, weight: FontWeight = FontWeight.Normal) = TextStyle(fontFamily = Hanken, fontWeight = weight, fontSize = size.sp, lineHeight = (size * 1.5f).sp, color = color)
    val label = TextStyle(fontFamily = Hanken, fontWeight = FontWeight.SemiBold, fontSize = 11.sp, letterSpacing = (0.1f * 11f).sp, color = Cos.Muted)
    val mono = TextStyle(fontFamily = GeistMono, fontSize = 12.sp, color = Cos.Muted)
    val key = TextStyle(fontFamily = Hanken, fontWeight = FontWeight.SemiBold, fontSize = 14.sp, color = Cos.Text)
    private fun Double.em(size: Int) = (this * size).sp
}
