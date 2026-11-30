package app.helix.design

import kotlin.test.*

class HelixTokensTest {
    private val surfaces = listOf(HelixColors.Bg0, HelixColors.Bg1, HelixColors.Bg2, HelixColors.Bg3)

    @Test fun bodyTextMeetsContrastOnEverySurface() {
        for (bg in surfaces) for (fg in listOf(HelixColors.Ink1, HelixColors.Ink2, HelixColors.Ink3, HelixColors.Ink4))
            assertTrue(Contrast.ratio(fg, bg) >= HelixA11y.MinTextContrast, "ink $fg on $bg = ${Contrast.ratio(fg, bg)}")
    }
    @Test fun accentAndStatusColoursAreReadableOnSurfaces() {
        for (fg in listOf(HelixColors.Accent, HelixColors.Cool, HelixColors.Ok, HelixColors.Warn, HelixColors.Bad))
            assertTrue(Contrast.ratio(fg, HelixColors.Bg1) >= HelixA11y.MinTextContrast, "colour $fg")
        assertTrue(Contrast.ratio(HelixColors.AccentInk, HelixColors.Accent) >= HelixA11y.MinTextContrast)
    }
    @Test fun televisionTypeIsLargerThanTabletThanPhone() {
        val p = HelixType.Phone; val t = HelixType.Tablet; val tv = HelixType.Television
        assertTrue(tv.body > t.body && t.body >= p.body)
        assertTrue(tv.caption >= 16, "nothing smaller than 16sp at ten feet")
    }
    @Test fun targetsAndFocusMeetMinimums() {
        assertTrue(HelixA11y.MinTouchTargetDp >= 48); assertTrue(HelixA11y.TvMinFocusTargetDp >= 56); assertTrue(HelixA11y.FocusRingDp >= 3)
    }
    @Test fun spacingKeepsTheFourPointRhythm() {
        listOf(HelixSpacing.S1, HelixSpacing.S2, HelixSpacing.S3, HelixSpacing.S4, HelixSpacing.S5, HelixSpacing.S6, HelixSpacing.S7, HelixSpacing.S8, HelixSpacing.S9, HelixSpacing.S10)
            .forEach { assertEquals(0, it % 4) }
    }
}
