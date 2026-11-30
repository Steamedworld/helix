package app.helix.design

/**
 * Helix design tokens. Values are the sRGB conversions of the web app's OKLCH tokens in
 * packages/frontend/src/styles/global.css, so web, phone, tablet and TV share one identity: warm near-black
 * surfaces, an amber accent, serif display type over a clean sans UI face.
 * Pure Kotlin so Compose modules (Android) and tests consume the same values; contrast is verified in tests.
 */
object HelixColors {
    const val Bg0: Long = 0xFF0F0D0B; const val Bg1: Long = 0xFF161311; const val Bg2: Long = 0xFF1D1A17
    const val Bg3: Long = 0xFF272320; const val Bg4: Long = 0xFF37322E
    const val Accent: Long = 0xFFE8BC78; const val AccentInk: Long = 0xFF0E0A08
    const val AccentSoft: Long = 0x1AE8BC78; const val AccentLine: Long = 0x59E8BC78
    const val Ink1: Long = 0xFFF5F1EC; const val Ink2: Long = 0xFFC8C3BD; const val Ink3: Long = 0xFFA9A49E; const val Ink4: Long = 0xFF908B86
    const val Cool: Long = 0xFF5FBACA; const val Ok: Long = 0xFF85CA98; const val Warn: Long = 0xFFF2AD73; const val Bad: Long = 0xFFE47C75
    const val Line1: Long = 0x14FFFFFF; const val Line2: Long = 0x24FFFFFF
}

/** 4-pt rhythm shared with the web (--s-1…--s-10), in dp. */
object HelixSpacing { const val S1 = 4; const val S2 = 8; const val S3 = 12; const val S4 = 16; const val S5 = 20; const val S6 = 24; const val S7 = 32; const val S8 = 40; const val S9 = 56; const val S10 = 72 }

object HelixRadius { const val R1 = 6; const val R2 = 10; const val R3 = 14; const val R4 = 20; const val Pill = 999 }

enum class FormFactor { Phone, Tablet, Television }

/** Type scale in sp. Television is sized for roughly 3 m viewing distance: nothing below 16 sp, body 20 sp. */
data class TypeScale(val display: Int, val title: Int, val body: Int, val label: Int, val caption: Int)

object HelixType {
    const val DisplayFamily = "Instrument Serif"   // falls back to a platform serif
    const val UiFamily = "Geist"                   // falls back to the platform sans
    const val MonoFamily = "Geist Mono"
    val Phone = TypeScale(display = 36, title = 20, body = 15, label = 13, caption = 12)
    val Tablet = TypeScale(display = 44, title = 22, body = 16, label = 14, caption = 12)
    val Television = TypeScale(display = 56, title = 30, body = 22, label = 18, caption = 16)
    fun forFormFactor(f: FormFactor) = when (f) { FormFactor.Phone -> Phone; FormFactor.Tablet -> Tablet; FormFactor.Television -> Television }
}

/** Interaction and accessibility minimums. */
object HelixA11y {
    const val MinTouchTargetDp = 48
    const val TvMinFocusTargetDp = 56
    /** Focus is shown with a 3 dp accent ring and a 1.06 scale; never colour alone. */
    const val FocusRingDp = 3
    const val TvFocusScale = 1.06f
    /** Overscan-safe margins for television, as a fraction of the screen. */
    const val TvSafeAreaFraction = 0.05f
    const val MinTextContrast = 4.5
}

/** Artwork treatment: posters are 2:3, backdrops 16:9; scrim keeps text legible over any image. */
object HelixArtwork { const val PosterAspect = 2f / 3f; const val BackdropAspect = 16f / 9f; const val ScrimAlpha = 0.72f; const val PlaceholderColor: Long = HelixColors.Bg3 }

object HelixMotion { const val FastMs = 120; const val BaseMs = 220; const val SlowMs = 420; const val TvFocusMs = 100 /* keep TV focus snappy on low-power chips */ }

object Contrast {
    private fun lin(c: Int): Double { val s = c / 255.0; return if (s <= 0.03928) s / 12.92 else Math.pow((s + 0.055) / 1.055, 2.4) }
    private fun lum(argb: Long): Double =
        0.2126 * lin(((argb shr 16) and 0xFF).toInt()) + 0.7152 * lin(((argb shr 8) and 0xFF).toInt()) + 0.0722 * lin((argb and 0xFF).toInt())
    fun ratio(fg: Long, bg: Long): Double { val a = lum(fg); val b = lum(bg); return (maxOf(a, b) + 0.05) / (minOf(a, b) + 0.05) }
}
