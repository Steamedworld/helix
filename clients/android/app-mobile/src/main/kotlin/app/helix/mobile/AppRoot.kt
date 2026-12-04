package app.helix.mobile

import androidx.compose.runtime.*
import app.helix.android.*

@Composable
fun AppRoot(activity: MainActivity) {
    // Cinema OS entry (Find your Home, Sign in, Who's watching) over the same AppViewModel and native session.
    val account = app.helix.cinema.helix.rememberHelixAccount()
    when (val s = account.appState) {
        // Signed in: Cinema OS over the real Home (library, Media3 screening, downloads, Helix Connect).
        is AppState.Ready -> app.helix.cinema.helix.HelixCinemaPhone(account, onPlaying = { activity.pipEligible.value = it }, onLandscape = activity::landscape)
        else -> app.helix.cinema.phone.PhoneEntry(account)
    }
}
