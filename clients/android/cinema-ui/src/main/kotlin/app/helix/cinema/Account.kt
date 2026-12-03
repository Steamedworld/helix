package app.helix.cinema

import androidx.compose.runtime.staticCompositionLocalOf

/**
 * Who is using this device, as the platform knows it. The presentation never decides this itself: production supplies
 * an implementation over the Helix session (native sign-in, member switching, television pairing); review builds supply
 * a demonstration one from :cinema-demo. Screens only read [entry] and call the actions.
 */
sealed interface EntryState {
    /** Restoring a saved session. */
    data object Starting : EntryState
    /** No Home chosen on this device yet. */
    data object NeedsHome : EntryState
    /** A Home is chosen. [members] are the household members already signed in on this device (switching needs no password). */
    data class NeedsSignIn(val home: String, val secure: Boolean, val members: List<Member>, val notice: String? = null) : EntryState
    data class Ready(val member: Member, val home: String) : EntryState
}

/** Television sign-in by code: the television shows a code, a signed-in member approves it on another device. */
sealed interface PairingState {
    data object Idle : PairingState
    data object Starting : PairingState
    data class Showing(val code: String, val expiresAtMs: Long) : PairingState
    data class Ended(val message: String) : PairingState
}

/** A television asking to be signed in, as the Home describes it after a code lookup. */
data class TelevisionRequest(val deviceName: String, val platform: String)

/** A Home this device can see without typing an address. Empty when the platform has no discovery. */
data class NearbyHome(val name: String, val address: String)

interface CinemaAccount {
    val entry: EntryState
    /** True while a connect / sign-in request is outstanding. */
    val busy: Boolean
    /** The last refusal, in the Home's or the platform's words. */
    val error: String?
    val pairing: PairingState
    val nearby: List<NearbyHome> get() = emptyList()
    /** Optional footnote under an entry screen ("connect", "signin", "pairing"); review builds label themselves here. */
    fun note(screen: String): String? = null

    fun connect(address: String)
    fun signIn(name: String, password: String)
    fun switchMember(id: String)
    /** Back to the member list to add or pick someone, keeping every member's session. */
    fun addMember()
    fun signOut()
    fun forgetHome()
    fun clearError()
    fun startPairing()
    fun cancelPairing()

    /** Phone / tablet side of television pairing. Failures carry the Home's message. */
    suspend fun lookupTelevision(code: String): Result<TelevisionRequest>
    suspend fun decideTelevision(code: String, approve: Boolean): Result<Unit>
}

/** Null in hosts that render screens without an account (screenshot fixtures). */
val LocalAccount = staticCompositionLocalOf<CinemaAccount?> { null }

/** The signed-in member when the account says so, else the source's own idea of "me" (screenshot fixtures). */
fun currentMember(account: CinemaAccount?, source: CinemaSource?): Member? =
    (account?.entry as? EntryState.Ready)?.member ?: source?.members()?.firstOrNull { it.me }
