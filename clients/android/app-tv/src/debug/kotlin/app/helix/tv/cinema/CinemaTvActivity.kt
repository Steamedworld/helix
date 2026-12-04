package app.helix.tv.cinema

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.remember
import androidx.lifecycle.lifecycleScope
import androidx.compose.ui.Modifier
import app.helix.cinema.demo.DemoSource
import app.helix.cinema.tv.TvApp
import app.helix.cinema.tv.TvNav

/** Cinema OS VIII television on the demonstration adapter. Debug builds only. */
class CinemaTvActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContent {
            val source = remember { DemoSource(applicationContext) }
            val nav = remember { TvNav() }
            val platform = remember { app.helix.cinema.demo.DemoPlatform(source, lifecycleScope) }
            Box(Modifier.fillMaxSize()) { androidx.compose.runtime.CompositionLocalProvider(app.helix.cinema.LocalCinemaServices provides app.helix.cinema.demo.DemoServices) { platform.Provide { TvApp(source, nav) } } }
        }
    }
}
