package app.helix.cinema.helix

import app.helix.android.AppState
import app.helix.android.PairingUi
import app.helix.cinema.EntryState
import app.helix.cinema.PairingState
import app.helix.model.HelixUser
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertIs
import kotlin.test.assertTrue
import kotlin.test.assertFalse

class AccountMappingTest {
    private val ann = HelixUser("u1", "ann", "Ann", "admin")
    private val bo = HelixUser("u2", "bo", "Bo", "user")

    @Test fun everyPlatformStateMapsToOneEntryState() {
        assertEquals(EntryState.Starting, entryOf(AppState.Booting))
        assertEquals(EntryState.NeedsHome, entryOf(AppState.NeedsHome))
        val s = entryOf(AppState.NeedsSignIn("https://films.example/", listOf(ann, bo), "Your session ended. Please sign in again."))
        assertIs<EntryState.NeedsSignIn>(s)
        assertEquals("films.example", s.home); assertTrue(s.secure)
        assertEquals(listOf("Owner", "Member"), s.members.map { it.role })
        assertEquals("Your session ended. Please sign in again.", s.notice)
        val r = entryOf(AppState.Ready(bo, "http://127.0.0.1:8080/"))
        assertIs<EntryState.Ready>(r); assertTrue(r.member.me); assertEquals("Bo", r.member.name); assertEquals("127.0.0.1:8080", r.home)
    }

    @Test fun aCleartextHomeIsNeverLabelledProtected() {
        val s = entryOf(AppState.NeedsSignIn("http://127.0.0.1:8080/", emptyList())) as EntryState.NeedsSignIn
        assertFalse(s.secure)
    }

    @Test fun pairingStatesMapOneToOne() {
        assertEquals(PairingState.Idle, pairingOf(PairingUi.Idle))
        assertEquals(PairingState.Starting, pairingOf(PairingUi.Starting))
        assertEquals(PairingState.Showing("K7M-2QD", 99L), pairingOf(PairingUi.Showing("K7M-2QD", 99L)))
        assertEquals(PairingState.Ended("The code expired."), pairingOf(PairingUi.Ended("The code expired.")))
    }
}
