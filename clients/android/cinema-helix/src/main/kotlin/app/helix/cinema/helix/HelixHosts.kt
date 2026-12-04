package app.helix.cinema.helix

import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.Dp
import app.helix.android.Helix
import app.helix.cinema.*
import app.helix.cinema.phone.PhoneApp
import app.helix.cinema.phone.PhoneNav
import app.helix.cinema.phone.PhoneRoute
import app.helix.cinema.tv.TvApp
import app.helix.cinema.tv.TvNav
import app.helix.cinema.tv.TvRoute
import okhttp3.Request

/**
 * Production Cinema OS for a member who is signed in: the library from [HelixCinemaSource] and the platform pieces this
 * build supplies. Anything not supplied shows an honest "not available here" state; nothing falls back to fixtures.
 * One host per member: switching member builds a fresh source, so nothing of one member's library is shown to another.
 */
@Composable
fun HelixCinemaPhone(account: HelixAccount, modifier: Modifier = Modifier, statusBarOverride: Dp? = null, onPlaying: (Boolean) -> Unit = {}) {
    val ready = account.entry as? EntryState.Ready ?: return
    key(ready.member.id) {
        HelixPlatform(account, ready, onPlaying, downloads = true) { source -> PhoneApp(source, remember { PhoneNav(PhoneRoute.Ambient) }, modifier, statusBarOverride) }
    }
}

@Composable
fun HelixCinemaTv(account: HelixAccount, modifier: Modifier = Modifier) {
    val ready = account.entry as? EntryState.Ready ?: return
    key(ready.member.id) {
        HelixPlatform(account, ready, {}, downloads = false) { source -> TvApp(source, remember { TvNav(TvRoute.Home) }, modifier) }
    }
}

@Composable
private fun HelixPlatform(account: HelixAccount, ready: EntryState.Ready, onPlaying: (Boolean) -> Unit, downloads: Boolean, content: @Composable (HelixCinemaSource) -> Unit) {
    val c = Helix.container
    val api = c.api() ?: return
    val scope = rememberCoroutineScope()
    val source = remember { HelixCinemaSource(api, ready.member, scope) }
    DisposableEffect(Unit) {
        // Artwork: the Home's image URLs, fetched with the same plain client the classic app's image loader uses.
        ArtCache.remote = { url -> c.mediaClient.newCall(Request.Builder().url(url).build()).execute().use { r -> if (r.isSuccessful) r.body?.bytes() else null } }
        onDispose { }
    }
    val screening = remember { HelixScreening({ ready.home.ifBlank { "Your Home" } }, onPlaying) }
    // Downloads exist on phones and tablets only; the television streams from the Home.
    val offline = remember { if (downloads) HelixOffline(c.offline, scope, ready.member.name, source) else null }
    CompositionLocalProvider(LocalAccount provides account, LocalScreening provides screening, LocalOffline provides offline) { content(source) }
}
