package app.helix.android

import kotlin.test.Test
import kotlin.test.assertEquals

class UiKitTest {
    @Test fun formatsMinutesAndSeconds() { assertEquals("1:05", formatTime(65_000)); Unit }
    @Test fun formatsHours() { assertEquals("1:01:01", formatTime(3_661_000)); Unit }
    @Test fun clampsNegative() { assertEquals("0:00", formatTime(-5_000)); Unit }
}
