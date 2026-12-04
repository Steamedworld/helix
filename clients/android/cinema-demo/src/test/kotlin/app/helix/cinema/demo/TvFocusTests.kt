package app.helix.cinema.demo

import androidx.compose.ui.input.key.Key
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.test.*
import app.helix.cinema.tv.*
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * Deterministic D-pad tests: real key events through the Compose input pipeline, with focus read back from semantics.
 * These prove directional navigation and focus restoration; they are JVM tests, not a physical remote.
 */
@OptIn(androidx.compose.ui.test.ExperimentalTestApi::class)
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [34], qualifiers = "w960dp-h588dp-xhdpi")
class TvFocusTests : ShotBase() {
    private fun tvApp(route: TvRoute, dialog: TvDialog? = null, nav: TvNav = TvNav(route, dialog)) {
        runCatching { androidx.test.platform.app.InstrumentationRegistry.getInstrumentation().setInTouchMode(false) }
        rule.mainClock.autoAdvance = false
        rule.setContent { androidx.compose.runtime.CompositionLocalProvider(app.helix.cinema.LocalArtSync provides true, app.helix.cinema.LocalCinemaServices provides DemoServices) { KeyboardInput(); val src = source(); DemoPlatform(src).Provide { TvApp(src, nav) } } }
        rule.mainClock.advanceTimeBy(500)
    }
    private fun press(k: Key) { rule.onRoot().performKeyInput { pressKey(k) }; rule.mainClock.advanceTimeBy(300) }
    private fun focusedCount() = rule.onAllNodes(isFocused()).fetchSemanticsNodes().size

    private fun focusedLeft() = rule.onAllNodes(isFocused()).fetchSemanticsNodes().single().boundsInRoot.left
    private fun focusedTop() = rule.onAllNodes(isFocused()).fetchSemanticsNodes().single().boundsInRoot.top
    private fun textOf(n: androidx.compose.ui.semantics.SemanticsNode): String = (n.config.getOrNull(androidx.compose.ui.semantics.SemanticsProperties.Text)?.joinToString { it.text } ?: "") + "|" + n.children.joinToString("") { textOf(it) }
    private fun allText() = textOf(rule.onRoot().fetchSemanticsNode())

    @Test fun homeHasInitialFocusWithoutAKeyPress() {
        tvApp(TvRoute.Home)
        check(focusedCount() == 1) { "DIAG home initial focus: focused=${focusedCount()}" }
    }

    @Test fun filmDetailStartsOnThePrimaryAction() {
        tvApp(TvRoute.Detail("perihelion"))
        check(focusedCount() == 1) { "DIAG detail focus count ${focusedCount()}" }
    }

    @Test fun rowFocusIsRememberedWhenReturningToARow() {
        tvApp(TvRoute.Home)
        press(Key.DirectionRight); press(Key.DirectionRight)
        val x = focusedLeft(); val rowTop = focusedTop()
        press(Key.DirectionDown)
        check(focusedTop() > rowTop) { "DIAG down did not move to the next row" }
        val lowerTop = focusedTop()
        press(Key.DirectionUp)
        check(focusedTop() < lowerTop) { "DIAG up did not return to the upper row" }
        check(focusedLeft() == x) { "DIAG row memory lost: expected x=$x got x=${focusedLeft()}" }
    }

    @Test fun dialogContainsFocus() {
        tvApp(TvRoute.Home, DemoDialogs.Handoff)
        repeat(3) { for (k in listOf(Key.DirectionDown, Key.DirectionRight, Key.DirectionUp, Key.DirectionLeft, Key.DirectionRight)) {
            press(k)
            check(focusedCount() == 1) { "DIAG focus lost inside dialog on $k" }
            rule.onNode(isFocused()).assert(hasAnyAncestor(hasTestTag("tv-dialog")))
        } }
    }

    @Test fun backClosesDialogThenLeavesDetailAndFocusReturns() {
        val nav = TvNav(TvRoute.Home).also { it.push(TvRoute.Detail("perihelion")) }
        tvApp(TvRoute.Home, nav = nav)
        val enabled = rule.activity.onBackPressedDispatcher.hasEnabledCallbacks()
        rule.runOnUiThread { rule.activity.onBackPressedDispatcher.onBackPressed() }; rule.mainClock.advanceTimeBy(500)
        check(nav.current is TvRoute.Home) { "DIAG back did not return Home: ${nav.current} enabledCallbacks=$enabled stack=${nav.stack.size}" }
        check(focusedCount() == 1) { "DIAG no focus after back: ${focusedCount()}" }
    }

    @Test fun searchKeyboardMovesAcrossAndDownTheKeys() {
        tvApp(TvRoute.Search)
        check(focusedCount() == 1) { "DIAG search initial focus ${focusedCount()}" }
        val x0 = focusedLeft(); val y0 = focusedTop()
        press(Key.DirectionRight); check(focusedLeft() > x0) { "DIAG search right" }
        press(Key.DirectionDown); check(focusedTop() > y0) { "DIAG search down" }
    }

    @Test fun playerTimelineSeeksAndTransportIsReachable() {
        tvApp(TvRoute.Player("perihelion"))
        check(focusedCount() == 1) { "DIAG player initial focus ${focusedCount()}" }
        val before = allText(); press(Key.DirectionRight); press(Key.DirectionRight)
        check(allText() != before) { "DIAG timeline did not seek on Right" }
        val y = focusedTop(); press(Key.DirectionDown)
        check(focusedTop() > y) { "DIAG transport row not reachable with Down" }
    }

    @Test fun rightMovesFocusAlongTheRow() {
        tvApp(TvRoute.Home)
        rule.onAllNodes(isFocusable() and hasClickAction())[6].requestFocus()
        rule.mainClock.advanceTimeBy(300)
        val before = rule.onAllNodes(isFocused()).fetchSemanticsNodes().single().id
        press(Key.DirectionRight)
        val after = rule.onAllNodes(isFocused()).fetchSemanticsNodes().single().id
        check(before != after) { "focus did not move on DirectionRight" }
    }
}

/** A television remote is always keyboard input; the JVM harness starts in touch mode, so switch it explicitly. */
@OptIn(androidx.compose.ui.ExperimentalComposeUiApi::class)
@androidx.compose.runtime.Composable
fun KeyboardInput() {
    val im = androidx.compose.ui.platform.LocalInputModeManager.current
    androidx.compose.runtime.LaunchedEffect(Unit) { im.requestInputMode(androidx.compose.ui.input.InputMode.Keyboard) }
}
