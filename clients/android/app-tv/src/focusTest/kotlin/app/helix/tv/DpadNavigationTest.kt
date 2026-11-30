package app.helix.tv

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.Text
import androidx.compose.ui.ExperimentalComposeUiApi
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.focus.focusRestorer
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.unit.dp
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import kotlin.test.assertEquals

/**
 * D-pad navigation on the real TV focus components (Focusable/TvButton/TvCard building blocks) under Robolectric:
 * focus moves between rows and the top bar, edges never trap focus, and focus returns to the remembered item.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], qualifiers = "w960dp-h540dp")
@OptIn(ExperimentalTestApi::class)
class DpadNavigationTest {
    @get:Rule val rule = createComposeRule()
    @Before fun reset() { FocusMemory.clear() }

    @OptIn(ExperimentalComposeUiApi::class)
    private fun screen() = rule.setContent {
        Column {
            Row { TvButton("Home", {}, Modifier.testTag("bar-home")); TvButton("Search", {}, Modifier.testTag("bar-search")) }
            LazyColumn {
                items(listOf("a", "b")) { row ->
                    LazyRow(Modifier.focusRestorer().height(80.dp)) {
                        items((0 until 4).toList()) { i ->
                            Focusable({}, Modifier.width(120.dp).testTag("$row$i"), screen = "t-$row", id = "$row$i") { Text("$row$i") }
                        }
                    }
                }
            }
        }
    }

    @OptIn(ExperimentalTestApi::class) private fun key(k: Key) = rule.onRoot().performKeyInput { pressKey(k) }

    @Test fun focusMovesAcrossRowsAndBackToTheBarWithoutTraps() {
        screen()
        rule.onNodeWithTag("bar-home").requestFocus()
        key(Key.DirectionRight); rule.onNodeWithTag("bar-search").assertIsFocused()
        key(Key.DirectionDown); // from the bar into the first row
        rule.onNodeWithTag("a0").assertIsFocused()
        repeat(3) { key(Key.DirectionRight) }; rule.onNodeWithTag("a3").assertIsFocused()
        key(Key.DirectionRight); rule.onNodeWithTag("a3").assertIsFocused() // right edge: stays put, not lost
        key(Key.DirectionDown); rule.onNodeWithTag("b3").assertIsFocused()
        key(Key.DirectionUp); key(Key.DirectionUp)                          // out of the grid, back to the top bar
        rule.onNodeWithTag("bar-search").assertIsFocused()
    }

    @Test fun focusIsRestoredToTheLastFocusedItem() {
        screen()
        rule.onNodeWithTag("a0").requestFocus(); key(Key.DirectionDown); key(Key.DirectionRight); key(Key.DirectionRight)
        rule.onNodeWithTag("b2").assertIsFocused()
        assertEquals("b2", FocusMemory.recall("t-b"))
    }

    @Test fun remembersPerScreenAndRecomposesToTheRememberedItem() {
        FocusMemory.remember("t-a", "a2")
        screen()
        rule.waitForIdle()
        rule.onNodeWithTag("a2").assertIsFocused()
    }
}
