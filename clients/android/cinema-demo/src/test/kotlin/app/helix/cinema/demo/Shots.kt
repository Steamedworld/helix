package app.helix.cinema.demo

import android.graphics.Bitmap
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.test.captureToImage
import androidx.activity.ComponentActivity
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import android.graphics.Canvas
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.graphics.asAndroidBitmap
import androidx.compose.ui.unit.dp
import androidx.test.core.app.ApplicationProvider
import app.helix.cinema.*
import app.helix.cinema.phone.*
import org.junit.Rule
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.io.File

/** Renders Cinema OS surfaces on the JVM (Robolectric native graphics) and writes PNGs for design review. */
abstract class ShotBase {
    @get:Rule val rule = createAndroidComposeRule<ComponentActivity>()
    val outDir = File(System.getenv("SHOT_DIR") ?: "build/shots").also { it.mkdirs() }
    fun source() = DemoSource(ApplicationProvider.getApplicationContext())
    fun shot(name: String, content: @Composable () -> Unit) {
        // Screens contain demonstration clocks (delay loops), so the test clock is driven by hand instead of waiting for idle.
        rule.mainClock.autoAdvance = false
        rule.setContent { CompositionLocalProvider(LocalArtSync provides true) { content() } }
        rule.mainClock.advanceTimeBy(400)
        val v = rule.activity.findViewById<android.view.View>(android.R.id.content)
        val bmp = Bitmap.createBitmap(v.width, v.height, Bitmap.Config.ARGB_8888)
        v.draw(Canvas(bmp))
        File(outDir, "$name.png").outputStream().use { bmp.compress(Bitmap.CompressFormat.PNG, 100, it) }
    }
    fun phone(name: String, route: PhoneRoute, online: Boolean = true) = shot(name) { PhoneApp(source(), PhoneNav(route, online), statusBarOverride = 30.dp) }
}

@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [34], qualifiers = "w412dp-h892dp-xxhdpi")
class PhoneShots : ShotBase() {
    @org.junit.Test fun launch() = phone("ph-00-launch", PhoneRoute.Launch)
    @org.junit.Test fun connect() = phone("ph-01-connect", PhoneRoute.Connect)
    @org.junit.Test fun signin() = phone("ph-02-signin", PhoneRoute.SignIn)
    @org.junit.Test fun members() = phone("ph-03-members", PhoneRoute.Members)
    @org.junit.Test fun ambient() = phone("ph-04-ambient", PhoneRoute.Ambient)
    @org.junit.Test fun explore() = phone("ph-05-explore", PhoneRoute.Explore())
    @org.junit.Test fun search() = phone("ph-06-search", PhoneRoute.Explore("glass"))
    @org.junit.Test fun library() = phone("ph-07-library", PhoneRoute.Library())
    @org.junit.Test fun collections() = phone("ph-08-collections", PhoneRoute.Library("collections"))
    @org.junit.Test fun detailSeries() = phone("ph-09-detail-series", PhoneRoute.Detail("harbour"))
    @org.junit.Test fun detailFilm() = phone("ph-10-detail-film", PhoneRoute.Detail("glasshouse"))
    @org.junit.Test fun quality() = phone("ph-11-quality", PhoneRoute.Detail("glasshouse", "quality"))
    @org.junit.Test fun connectSheet() = phone("ph-12-connect-sheet", PhoneRoute.Detail("perihelion", "connect"))
    @org.junit.Test fun downloads() = phone("ph-13-downloads", PhoneRoute.Downloads())
    @org.junit.Test fun downloadsOffline() = phone("ph-14-downloads-offline", PhoneRoute.Downloads(), online = false)
    @org.junit.Test fun conflict() = phone("ph-15-conflict", PhoneRoute.Downloads(conflict = true))
    @org.junit.Test fun you() = phone("ph-16-you", PhoneRoute.You)
    @org.junit.Test fun settings() = phone("ph-17-settings", PhoneRoute.Settings)
    @org.junit.Test fun remote() = phone("ph-19-remote", PhoneRoute.Remote("nightbus"))
}

@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [34], qualifiers = "w892dp-h412dp-xxhdpi")
class PhoneLandscapeShots : ShotBase() {
    @org.junit.Test fun screening() = phone("ph-18-screening", PhoneRoute.Player("nightbus", ui = true))
    @org.junit.Test fun interruption() = phone("ph-18b-interruption", PhoneRoute.Player("nightbus", ui = true, fail = true))
    @org.junit.Test fun menu() = phone("ph-18c-menu", PhoneRoute.Player("nightbus", ui = true, sheet = "subs"))
}

@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [34], qualifiers = "w800dp-h1280dp-xhdpi")
class TabletPortraitShots : ShotBase() {
    @org.junit.Test fun ambient() = phone("tp-04-ambient", PhoneRoute.Ambient)
    @org.junit.Test fun library() = phone("tp-07-library", PhoneRoute.Library())
    @org.junit.Test fun detail() = phone("tp-09-detail", PhoneRoute.Detail("harbour"))
    @org.junit.Test fun downloads() = phone("tp-13-downloads", PhoneRoute.Downloads())
}

@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [34], qualifiers = "w1280dp-h800dp-xhdpi")
class TabletLandscapeShots : ShotBase() {
    @org.junit.Test fun ambient() = phone("tl-04-ambient", PhoneRoute.Ambient)
    @org.junit.Test fun library() = phone("tl-07-library", PhoneRoute.Library())
    @org.junit.Test fun explore() = phone("tl-05-explore", PhoneRoute.Explore())
    @org.junit.Test fun detail() = phone("tl-09-detail", PhoneRoute.Detail("harbour"))
}
