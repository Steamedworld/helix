package app.helix.android

import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.material3.*
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.sp
import app.helix.design.*

/** Helix is a dark-first product: one warm, near-black palette on every form factor. Colours come from core-design. */
object HelixPalette {
    val Bg0 = Color(HelixColors.Bg0); val Bg1 = Color(HelixColors.Bg1); val Bg2 = Color(HelixColors.Bg2); val Bg3 = Color(HelixColors.Bg3); val Bg4 = Color(HelixColors.Bg4)
    val Accent = Color(HelixColors.Accent); val AccentInk = Color(HelixColors.AccentInk); val AccentSoft = Color(HelixColors.AccentSoft)
    val Ink1 = Color(HelixColors.Ink1); val Ink2 = Color(HelixColors.Ink2); val Ink3 = Color(HelixColors.Ink3); val Ink4 = Color(HelixColors.Ink4)
    val Ok = Color(HelixColors.Ok); val Warn = Color(HelixColors.Warn); val Bad = Color(HelixColors.Bad); val Line = Color(HelixColors.Line2)
}

/** Serif display face (Instrument Serif on the web) falls back to the platform serif; UI text uses the platform sans. */
fun helixTypography(f: FormFactor): Typography {
    val s = HelixType.forFormFactor(f)
    val display = FontFamily.Serif; val ui = FontFamily.SansSerif
    return Typography(
        displayLarge = TextStyle(fontFamily = display, fontSize = s.display.sp, lineHeight = (s.display * 1.1).sp, color = HelixPalette.Ink1),
        headlineMedium = TextStyle(fontFamily = display, fontSize = (s.title + 6).sp, lineHeight = (s.title * 1.4).sp, color = HelixPalette.Ink1),
        titleLarge = TextStyle(fontFamily = ui, fontWeight = FontWeight.SemiBold, fontSize = s.title.sp, lineHeight = (s.title * 1.3).sp),
        titleMedium = TextStyle(fontFamily = ui, fontWeight = FontWeight.SemiBold, fontSize = (s.body + 1).sp),
        bodyLarge = TextStyle(fontFamily = ui, fontSize = s.body.sp, lineHeight = (s.body * 1.5).sp),
        bodyMedium = TextStyle(fontFamily = ui, fontSize = s.body.sp, lineHeight = (s.body * 1.45).sp),
        labelLarge = TextStyle(fontFamily = ui, fontWeight = FontWeight.Medium, fontSize = s.label.sp),
        labelMedium = TextStyle(fontFamily = ui, fontSize = s.label.sp),
        bodySmall = TextStyle(fontFamily = ui, fontSize = s.caption.sp),
    )
}

@Composable
fun HelixTheme(formFactor: FormFactor = FormFactor.Phone, content: @Composable () -> Unit) {
    @Suppress("UNUSED_VARIABLE") val unused = isSystemInDarkTheme()   // Helix does not follow the system light theme (see DESIGN_SYSTEM.md)
    val colors = darkColorScheme(
        primary = HelixPalette.Accent, onPrimary = HelixPalette.AccentInk, primaryContainer = HelixPalette.Bg3, onPrimaryContainer = HelixPalette.Ink1,
        secondary = HelixPalette.Accent, onSecondary = HelixPalette.AccentInk,
        background = HelixPalette.Bg0, onBackground = HelixPalette.Ink1,
        surface = HelixPalette.Bg1, onSurface = HelixPalette.Ink1, surfaceVariant = HelixPalette.Bg2, onSurfaceVariant = HelixPalette.Ink2,
        surfaceContainer = HelixPalette.Bg2, surfaceContainerHigh = HelixPalette.Bg3, surfaceContainerHighest = HelixPalette.Bg4,
        outline = HelixPalette.Line, outlineVariant = HelixPalette.Line, error = HelixPalette.Bad, onError = HelixPalette.AccentInk,
    )
    MaterialTheme(colorScheme = colors, typography = helixTypography(formFactor), content = content)
}
