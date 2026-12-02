package app.helix.mobile.cinema

import android.content.pm.ActivityInfo
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.ui.Modifier
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.remember
import app.helix.cinema.demo.DemoSource
import app.helix.cinema.phone.LocalLandscapeRequest
import app.helix.cinema.phone.PhoneApp
import app.helix.cinema.phone.PhoneNav
import app.helix.cinema.demo.PhoneReviewOverlay

/** Cinema OS VIII phone and tablet, on the demonstration adapter. Debug builds only. */
class CinemaPhoneActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        setContent {
            val source = remember { DemoSource(applicationContext) }
            val nav = remember { PhoneNav() }
            CompositionLocalProvider(LocalLandscapeRequest provides { land ->
                requestedOrientation = if (land) ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE else ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED
            }) {
                Box(Modifier.fillMaxSize()) { androidx.compose.runtime.CompositionLocalProvider(app.helix.cinema.LocalCinemaServices provides app.helix.cinema.demo.DemoServices) { PhoneApp(source, nav); PhoneReviewOverlay(nav, source) } }
            }
        }
    }
}
