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
import androidx.lifecycle.lifecycleScope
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
            val source = remember { DemoSource(applicationContext, multiSeason = intent.getBooleanExtra("multi_season", false)) }
            val nav = remember { PhoneNav() }
            val platform = remember { app.helix.cinema.demo.DemoPlatform(source, lifecycleScope) }
            CompositionLocalProvider(LocalLandscapeRequest provides { land ->
                // Tablets (smallest width >= 600 dp) keep the user's rotation: forcing it rewrites the system rotation lock on some devices.
                if (resources.configuration.smallestScreenWidthDp < 600) {
                    requestedOrientation = if (land) ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE else ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED
                }
                val c = androidx.core.view.WindowCompat.getInsetsController(window, window.decorView)
                c.systemBarsBehavior = androidx.core.view.WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
                if (land) c.hide(androidx.core.view.WindowInsetsCompat.Type.systemBars()) else c.show(androidx.core.view.WindowInsetsCompat.Type.systemBars())
            }) {
                Box(Modifier.fillMaxSize()) { androidx.compose.runtime.CompositionLocalProvider(app.helix.cinema.LocalCinemaServices provides app.helix.cinema.demo.DemoServices) { platform.Provide { PhoneApp(source, nav); PhoneReviewOverlay(nav, source, platform) } } }
            }
        }
    }
}
