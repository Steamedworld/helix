package app.helix.tv

import androidx.compose.foundation.layout.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import app.helix.android.*

@Composable
fun TvRoot() {
    // Cinema OS television entry (Find your Home, pairing code, Who's watching) over the same AppViewModel.
    val account = app.helix.cinema.helix.rememberHelixAccount()
    Surface(Modifier.fillMaxSize(), color = HelixPalette.Bg0) {
        when (val s = account.appState) {
            // Signed in: Cinema OS over the real Home (library, Media3 screening, Helix Connect receiving).
            is AppState.Ready -> app.helix.cinema.helix.HelixCinemaTv(account)
            else -> app.helix.cinema.tv.TvEntry(account)
        }
    }
}
