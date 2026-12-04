package app.helix.cinema.helix

import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.Dp
import app.helix.android.Helix
import app.helix.cinema.*
import app.helix.cinema.phone.LocalLandscapeRequest
import app.helix.cinema.phone.PhoneApp
import app.helix.cinema.phone.PhoneNav
import app.helix.cinema.phone.PhoneRoute
import app.helix.cinema.tv.TvApp
import app.helix.cinema.tv.TvNav
import app.helix.cinema.tv.TvRoute
import app.helix.cast.CastController
import app.helix.cast.HttpCastApi
import kotlinx.coroutines.awaitCancellation
import kotlinx.coroutines.delay
import okhttp3.Request

/**
 * Production Cinema OS for a member who is signed in: the library from [HelixCinemaSource] and the platform pieces this
 * build supplies. Anything not supplied shows an honest "not available here" state; nothing falls back to fixtures.
 * One host per member: switching member builds a fresh source, so nothing of one member's library is shown to another.
 */
@Composable
fun HelixCinemaPhone(account: HelixAccount, modifier: Modifier = Modifier, statusBarOverride: Dp? = null, onPlaying: (Boolean) -> Unit = {}, onLandscape: (Boolean) -> Unit = {}) {
    val ready = account.entry as? EntryState.Ready ?: return
    key(ready.member.id) {
        HelixPlatform(account, ready, onPlaying, tv = false) { source ->
            CompositionLocalProvider(LocalLandscapeRequest provides onLandscape) { PhoneApp(source, remember { PhoneNav(PhoneRoute.Ambient) }, modifier, statusBarOverride) }
        }
    }
}

@Composable
fun HelixCinemaTv(account: HelixAccount, modifier: Modifier = Modifier) {
    val ready = account.entry as? EntryState.Ready ?: return
    key(ready.member.id) {
        HelixPlatform(account, ready, {}, tv = true) { source -> TvApp(source, remember { TvNav(TvRoute.Home) }, modifier) }
    }
}

@Composable
private fun HelixPlatform(account: HelixAccount, ready: EntryState.Ready, onPlaying: (Boolean) -> Unit, tv: Boolean, content: @Composable (HelixCinemaSource) -> Unit) {
    val c = Helix.container
    val api = c.api() ?: return
    val scope = rememberCoroutineScope()
    val source = remember { HelixCinemaSource(api, ready.member, scope) }
    DisposableEffect(Unit) {
        // Artwork: the Home's image URLs, fetched with the same plain client the classic app's image loader uses.
        ArtCache.remote = { url -> c.mediaClient.newCall(Request.Builder().url(url).build()).execute().use { r -> if (r.isSuccessful) r.body?.bytes() else null } }
        onDispose { }
    }
    val http = c.manager()?.http ?: return
    // Helix Connect over the Wave VI cast API: phones and tablets send, the television receives (opt-in, on this television only).
    val receiver = remember { if (tv) HelixReceiver(HttpCastApi(http), c.castPrefs(), scope) else null }
    val connect: CinemaConnect = remember { receiver ?: HelixConnect(CastController(HttpCastApi(http)), scope) }
    val screening = remember { HelixScreening({ ready.home.ifBlank { "Your Home" } }, onPlaying, receiver) }
    // Downloads exist on phones and tablets only; the television streams from the Home.
    val offline = remember { if (tv) null else HelixOffline(c.offline, scope, ready.member.name, source) }
    CompositionLocalProvider(LocalAccount provides account, LocalScreening provides screening, LocalOffline provides offline, LocalConnect provides connect, LocalCinemaServices provides HelixServices) { content(source) }
}

/**
 * Real timings for the presentation's hooks. The simulation hooks (playback tick, download step, Connect handshake) are
 * never used by the production screens, which read the Media3 player, the download records and the cast API instead.
 */
object HelixServices : CinemaServices {
    override suspend fun playbackTick() = awaitCancellation()
    override suspend fun downloadStep(): Int = awaitCancellation()
    override suspend fun connectHandshake() = awaitCancellation()
    override suspend fun launchDwell() = delay(1_200)
    /** Controls hide after four seconds of playback without a touch (the Wave VI television player's timing). */
    override suspend fun controlsIdle() = delay(4_000)
}
