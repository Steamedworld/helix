package app.helix.design

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull
import kotlin.test.assertTrue

class AdaptiveLayoutTest {
    @Test fun breakpoints() {
        assertEquals(WidthClass.Compact, AdaptiveLayout.widthClass(599)); assertEquals(WidthClass.Medium, AdaptiveLayout.widthClass(600))
        assertEquals(WidthClass.Medium, AdaptiveLayout.widthClass(839)); assertEquals(WidthClass.Expanded, AdaptiveLayout.widthClass(840)); Unit
    }
    @Test fun phoneUsesBottomBarAndNoSplit() { val s = AdaptiveLayout.spec(412); assertEquals(NavStyle.BottomBar, s.nav); assertTrue(!s.masterDetail); assertNull(s.detailPaneDp); Unit }
    @Test fun portraitTabletUsesRailWithoutSplit() { val s = AdaptiveLayout.spec(800); assertEquals(NavStyle.Rail, s.nav); assertTrue(!s.masterDetail); Unit }
    @Test fun landscapeTabletSplits() { val s = AdaptiveLayout.spec(1280); assertEquals(NavStyle.Rail, s.nav); assertTrue(s.masterDetail); assertEquals(420, s.detailPaneDp); Unit }
    @Test fun resizeIsPureFunctionOfWidth() { assertEquals(AdaptiveLayout.spec(700), AdaptiveLayout.spec(700)); assertEquals(AdaptiveLayout.spec(1280), AdaptiveLayout.spec(AdaptiveLayout.spec(1280).let { 1280 })); Unit }
}
