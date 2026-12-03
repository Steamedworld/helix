package app.helix.cinema.helix

import androidx.compose.runtime.Composable
import androidx.compose.runtime.State
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.remember
import androidx.lifecycle.viewmodel.compose.viewModel
import app.helix.android.AppState
import app.helix.android.AppViewModel
import app.helix.android.Helix
import app.helix.android.PairingUi
import app.helix.cinema.*
import app.helix.model.HelixJson
import app.helix.model.HelixUser
import app.helix.network.ApiException
import kotlinx.coroutines.CancellationException
import kotlinx.serialization.Serializable

/** Wire shapes of the existing pairing approval endpoints (`/api/v1/auth/pair/lookup`, `/pair/approve`). */
@Serializable internal data class PairCode(val code: String)
@Serializable internal data class PairDecision(val code: String, val decision: String)
@Serializable internal data class PairLookup(val deviceName: String = "", val platform: String = "", val expiresAt: Long = 0)
@Serializable internal data class PairDecided(val decision: String = "")

internal fun HelixUser.toMember(me: Boolean = false) = Member(id, displayName, if (role == "admin") "Owner" else "Member", me)

/** The Home as the viewer typed it, without scheme noise: "https://films.example" → "films.example". */
internal fun homeLabel(url: String): String = url.removePrefix("https://").removePrefix("http://").trimEnd('/')

/** Maps the platform's single source of entry state onto the presentation's. */
internal fun entryOf(s: AppState): EntryState = when (s) {
    AppState.Booting -> EntryState.Starting
    AppState.NeedsHome -> EntryState.NeedsHome
    is AppState.NeedsSignIn -> EntryState.NeedsSignIn(homeLabel(s.homeUrl), s.homeUrl.startsWith("https://"), s.members.map { it.toMember() }, s.notice)
    is AppState.Ready -> EntryState.Ready(s.user.toMember(me = true), homeLabel(s.homeUrl))
}

internal fun pairingOf(p: PairingUi): PairingState = when (p) {
    PairingUi.Idle -> PairingState.Idle
    PairingUi.Starting -> PairingState.Starting
    is PairingUi.Showing -> PairingState.Showing(p.code, p.expiresAt)
    is PairingUi.Ended -> PairingState.Ended(p.message)
}

/**
 * [CinemaAccount] over the Wave VI [AppViewModel]: native sign-in with per-device sessions in the Keystore-encrypted store,
 * member switching, sign-out (which removes that member's downloads) and television pairing. Nothing here checks a
 * credential itself; every decision is the Home's.
 */
class HelixAccount internal constructor(
    private val vm: AppViewModel,
    private val state: State<AppState>, private val busyState: State<Boolean>, private val errorState: State<String?>, private val pairingState: State<PairingUi>,
) : CinemaAccount {
    override val entry: EntryState get() = entryOf(state.value)
    override val busy: Boolean get() = busyState.value
    override val error: String? get() = errorState.value
    override val pairing: PairingState get() = pairingOf(pairingState.value)
    /** The platform state, for hosts that show other screens once a member is ready. */
    val appState: AppState get() = state.value

    override fun connect(address: String) { vm.connect(address) }
    override fun signIn(name: String, password: String) { vm.signIn(name, password) }
    override fun switchMember(id: String) { vm.switchMember(id) }
    override fun addMember() { vm.addMember() }
    override fun signOut() { vm.signOut() }
    override fun forgetHome() { vm.forgetHome() }
    override fun clearError() { vm.clearError() }
    override fun startPairing() { vm.startPairing() }
    override fun cancelPairing() { vm.cancelPairing() }

    override suspend fun lookupTelevision(code: String): Result<TelevisionRequest> = call {
        val http = Helix.container.manager()?.http ?: error("Not signed in.")
        val r = http.post("api/v1/auth/pair/lookup", HelixJson.encodeToString(PairCode.serializer(), PairCode(code.trim())), PairLookup.serializer())
        TelevisionRequest(r.deviceName.ifBlank { "A television" }, r.platform)
    }

    override suspend fun decideTelevision(code: String, approve: Boolean): Result<Unit> = call {
        val http = Helix.container.manager()?.http ?: error("Not signed in.")
        http.post("api/v1/auth/pair/approve", HelixJson.encodeToString(PairDecision.serializer(), PairDecision(code.trim(), if (approve) "approve" else "deny")), PairDecided.serializer())
        Unit
    }

    private suspend fun <T> call(block: suspend () -> T): Result<T> = try { Result.success(block()) }
        catch (e: CancellationException) { throw e }
        catch (e: ApiException) { Result.failure(IllegalStateException(e.message ?: "The Home refused that.")) }
        catch (e: Exception) { Result.failure(IllegalStateException("Couldn't reach your Home.")) }
}

/** The account for this screen's lifetime; the view model (and so the session) survives rotation and resizing. */
@Composable
fun rememberHelixAccount(): HelixAccount {
    val vm: AppViewModel = viewModel()
    val s = vm.state.collectAsState(); val b = vm.busy.collectAsState(); val e = vm.error.collectAsState(); val p = vm.pairing.collectAsState()
    return remember(vm) { HelixAccount(vm, s, b, e, p) }
}
