package app.helix.cinema.demo

import android.graphics.Bitmap
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.test.captureToImage
import androidx.activity.ComponentActivity
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import android.graphics.Canvas
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.*
import androidx.compose.ui.graphics.asAndroidBitmap
import androidx.compose.ui.unit.dp
import androidx.test.core.app.ApplicationProvider
import app.helix.cinema.*
import app.helix.cinema.phone.*
import app.helix.cinema.tv.*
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
    fun source(multiSeason: Boolean = false) = DemoSource(ApplicationProvider.getApplicationContext(), multiSeason)
    fun shot(name: String, before: () -> Unit = {}, content: @Composable () -> Unit) {
        // Screens contain demonstration clocks (delay loops), so the test clock is driven by hand instead of waiting for idle.
        rule.mainClock.autoAdvance = false
        rule.setContent { CompositionLocalProvider(LocalArtSync provides true, app.helix.cinema.LocalCinemaServices provides DemoServices) { content() } }
        rule.mainClock.advanceTimeBy(400)
        before(); rule.mainClock.advanceTimeBy(400)
        val v = rule.activity.findViewById<android.view.View>(android.R.id.content)
        val bmp = Bitmap.createBitmap(v.width, v.height, Bitmap.Config.ARGB_8888)
        v.draw(Canvas(bmp))
        File(outDir, "$name.png").outputStream().use { bmp.compress(Bitmap.CompressFormat.PNG, 100, it) }
    }
    fun phone(name: String, route: PhoneRoute, online: Boolean = true, setup: DemoPlatform.() -> Unit = {}) = shot(name) {
        val src = source(); val platform = DemoPlatform(src).apply { if (!online) goOnline(false); setup() }
        platform.Provide { PhoneApp(src, PhoneNav(route), statusBarOverride = 30.dp) }
    }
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
    @org.junit.Test fun downloads() = phone("ph-13-downloads", PhoneRoute.Downloads)
    @org.junit.Test fun dlUnreachable() = phone("ph-13-unreachable", PhoneRoute.Downloads) { downloads("unreachable") }
    @org.junit.Test fun dlWaiting() = phone("ph-13-waiting", PhoneRoute.Downloads) { downloads("waiting") }
    @org.junit.Test fun dlPreparing() = phone("ph-13-preparing", PhoneRoute.Downloads) { downloads("preparing") }
    @org.junit.Test fun dlDownloading() = phone("ph-13-downloading", PhoneRoute.Downloads) { downloads("downloading") }
    @org.junit.Test fun dlPaused() = phone("ph-13-paused", PhoneRoute.Downloads) { downloads("paused") }
    @org.junit.Test fun dlAvailable() = phone("ph-13-available", PhoneRoute.Downloads) { downloads("available") }
    @org.junit.Test fun dlExpiring() = phone("ph-13-expiring", PhoneRoute.Downloads) { downloads("expiring") }
    @org.junit.Test fun dlFailed() = phone("ph-13-failed", PhoneRoute.Downloads) { downloads("failed") }
    @org.junit.Test fun downloadsOffline() = phone("ph-14-downloads-offline", PhoneRoute.Downloads, online = false)
    @org.junit.Test fun conflict() = phone("ph-15-conflict", PhoneRoute.Downloads) { downloads(conflict = true) }
    @org.junit.Test fun you() = phone("ph-16-you", PhoneRoute.You)
    @org.junit.Test fun settings() = phone("ph-17-settings", PhoneRoute.Settings)
    @org.junit.Test fun devicesScreen() = phone("ph-20-connect", PhoneRoute.Devices)
    @org.junit.Test fun trustedHomes() = phone("ph-21-trusted-homes", PhoneRoute.TrustedHomes)
    @org.junit.Test fun remote() = phone("ph-19-remote", PhoneRoute.Remote("nightbus"))
}

@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [34], qualifiers = "w892dp-h412dp-xxhdpi")
class PhoneLandscapeShots : ShotBase() {
    @org.junit.Test fun screening() = phone("ph-18-screening", PhoneRoute.Player("nightbus", ui = true))
    @org.junit.Test fun interruption() = phone("ph-18b-interruption", PhoneRoute.Player("nightbus", ui = true)) { screening.fail = true }
    @org.junit.Test fun menu() = phone("ph-18c-menu", PhoneRoute.Player("nightbus", ui = true, sheet = "subs"))
}

/** Shared tablet states. Each window class below renders independently at its own size, never reusing another class's image. */
abstract class TabletStates(private val px: String) : ShotBase() {
    @org.junit.Test fun ambient() = phone("$px-04-ambient", PhoneRoute.Ambient)
    @org.junit.Test fun explore() = phone("$px-05-explore", PhoneRoute.Explore())
    @org.junit.Test fun library() = phone("$px-07-library", PhoneRoute.Library())
    @org.junit.Test fun inspector() = phone("$px-08-inspector-harbour", PhoneRoute.Library("series", "harbour"))
    @org.junit.Test fun inspectorMultiSeason() = shot("$px-08b-inspector-multiseason") { PhoneApp(source(true), PhoneNav(PhoneRoute.Library("series", "tidewater")), statusBarOverride = 30.dp) }
    /** Season selection exists only for multi-season series, opens on the season being watched, and switches the episode list. */
    @OptIn(androidx.compose.ui.test.ExperimentalTestApi::class)
    @org.junit.Test fun seasonSelection() {
                rule.setContent { CompositionLocalProvider(LocalArtSync provides true) { PhoneApp(source(true), PhoneNav(PhoneRoute.Library("series", "tidewater")), statusBarOverride = 30.dp) } }
        rule.waitForIdle()
        rule.onNodeWithContentDescription("Season 2").assertExists()
        rule.onNodeWithText("Low water").assertExists()          // opens on S2, the season being watched
        rule.onNodeWithText("Spring tide").assertDoesNotExist()
        rule.onNodeWithContentDescription("Season 1").performScrollTo().performClick(); rule.waitForIdle()
        rule.onNodeWithText("Spring tide").assertExists()
        rule.onNodeWithText("Low water").assertDoesNotExist()
        rule.onAllNodesWithText("Watched").assertCountEquals(4)   // all of S1 precedes the current episode S2 E2
    }
    @OptIn(androidx.compose.ui.test.ExperimentalTestApi::class)
    @org.junit.Test fun singleSeasonHasNoSelector() {
        rule.mainClock.autoAdvance = false
        rule.setContent { CompositionLocalProvider(LocalArtSync provides true, app.helix.cinema.LocalCinemaServices provides DemoServices) { PhoneApp(source(), PhoneNav(PhoneRoute.Library("series", "harbour")), statusBarOverride = 30.dp) } }
        rule.mainClock.advanceTimeBy(600)
        rule.onAllNodesWithContentDescription("Season 1").assertCountEquals(0)
    }
    @org.junit.Test fun detail() = phone("$px-09-detail", PhoneRoute.Detail("harbour"))
    @org.junit.Test fun downloads() = phone("$px-13-downloads", PhoneRoute.Downloads)
    @org.junit.Test fun you() = phone("$px-16-you", PhoneRoute.You)
    @org.junit.Test fun settings() = phone("$px-17-settings", PhoneRoute.Settings)
    @org.junit.Test fun devicesScreen() = phone("$px-20-connect", PhoneRoute.Devices)
    @org.junit.Test fun trustedHomes() = phone("$px-21-trusted-homes", PhoneRoute.TrustedHomes)
}

@RunWith(RobolectricTestRunner::class) @GraphicsMode(GraphicsMode.Mode.NATIVE) @Config(sdk = [34], qualifiers = "w600dp-h960dp-xhdpi")
class Fire8PortraitShots : TabletStates("f8p")

@RunWith(RobolectricTestRunner::class) @GraphicsMode(GraphicsMode.Mode.NATIVE) @Config(sdk = [34], qualifiers = "w960dp-h600dp-xhdpi")
class Fire8LandscapeShots : TabletStates("f8l")

@RunWith(RobolectricTestRunner::class) @GraphicsMode(GraphicsMode.Mode.NATIVE) @Config(sdk = [34], qualifiers = "w834dp-h1194dp-xhdpi")
class Tablet11PortraitShots : TabletStates("t11p")

@RunWith(RobolectricTestRunner::class) @GraphicsMode(GraphicsMode.Mode.NATIVE) @Config(sdk = [34], qualifiers = "w1194dp-h834dp-xhdpi")
class Tablet11LandscapeShots : TabletStates("t11l")

@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [34], qualifiers = "w960dp-h588dp-xhdpi")
class TvShots : ShotBase() {
    fun tv(name: String, route: TvRoute, dialog: TvDialog? = null, query: String = "") = shot(name) { KeyboardInput(); val src = source(); DemoPlatform(src).Provide { TvApp(src, TvNav(route, dialog).also { it.query = query }) } }
    @org.junit.Test fun detailFilmPerihelion() = tv("tv-11b-detail-perihelion", TvRoute.Detail("perihelion"))
    @org.junit.Test fun screeningPerihelion() = tv("tv-14b-screening-perihelion", TvRoute.Player("perihelion"))
    @org.junit.Test fun launch() = tv("tv-00-launch", TvRoute.Launch)
    @org.junit.Test fun pairing() = tv("tv-01-pairing", TvRoute.Pair)
    @org.junit.Test fun members() = tv("tv-02-members", TvRoute.Members)
    @org.junit.Test fun home() = tv("tv-03-home", TvRoute.Home)
    @org.junit.Test fun explore() = tv("tv-04-explore", TvRoute.Explore)
    @org.junit.Test fun library() = tv("tv-05-library", TvRoute.Library())
    @org.junit.Test fun watchlist() = tv("tv-06-watchlist", TvRoute.Library("watchlist"))
    @org.junit.Test fun history() = tv("tv-07-history", TvRoute.Library("history"))
    @org.junit.Test fun collections() = tv("tv-08-collections", TvRoute.Collections)
    @org.junit.Test fun search() = tv("tv-09-search", TvRoute.Search)
    @org.junit.Test fun searchResults() = tv("tv-10-search-results", TvRoute.Search, query = "gla")
    @org.junit.Test fun detailFilm() = tv("tv-11-detail-film", TvRoute.Detail("glasshouse"))
    @org.junit.Test fun detailSeries() = tv("tv-12-detail-series", TvRoute.Detail("harbour"))
    @org.junit.Test fun settings() = tv("tv-13-settings", TvRoute.Settings)
    @org.junit.Test fun screening() = tv("tv-14-screening", TvRoute.Player("nightbus"))
    @org.junit.Test fun conflict() = tv("tv-15-conflict", TvRoute.Detail("meridian"), DemoDialogs.Conflict)
    @org.junit.Test fun unreachable() = tv("tv-16-unreachable", TvRoute.Home, DemoDialogs.Unreachable)
    @org.junit.Test fun interruption() = tv("tv-17-interruption", TvRoute.Player("nightbus"), DemoDialogs.Interruption)
    @org.junit.Test fun handoff() = tv("tv-18-handoff", TvRoute.Home, DemoDialogs.Handoff)
}
