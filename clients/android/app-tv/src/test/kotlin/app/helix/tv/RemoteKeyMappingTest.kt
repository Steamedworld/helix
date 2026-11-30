package app.helix.tv

import androidx.compose.ui.input.key.Key
import org.junit.Test
import kotlin.test.assertEquals

/** Pure remote-key mapping (no Android runtime needed). */
class RemoteKeyMappingTest {
    @Test fun centerShowsControlsFirstThenToggles() {
        assertEquals(RemoteAction.ShowControls, remoteActionFor(false, Key.DirectionCenter))
        assertEquals(RemoteAction.TogglePlay, remoteActionFor(true, Key.DirectionCenter)); Unit
    }
    @Test fun mediaKeysAlwaysWork() {
        assertEquals(RemoteAction.TogglePlay, remoteActionFor(false, Key.MediaPlayPause))
        assertEquals(RemoteAction.SeekBack, remoteActionFor(false, Key.MediaRewind))
        assertEquals(RemoteAction.SeekForward, remoteActionFor(false, Key.MediaFastForward)); Unit
    }
    @Test fun arrowsSeekAndUpOpensTheMenu() {
        assertEquals(RemoteAction.SeekBack, remoteActionFor(true, Key.DirectionLeft)); assertEquals(RemoteAction.SeekForward, remoteActionFor(false, Key.DirectionRight))
        assertEquals(RemoteAction.ShowMenu, remoteActionFor(false, Key.DirectionUp)); assertEquals(RemoteAction.None, remoteActionFor(true, Key.A)); Unit
    }
}

