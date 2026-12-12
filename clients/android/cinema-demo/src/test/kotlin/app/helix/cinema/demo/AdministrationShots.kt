package app.helix.cinema.demo

import android.graphics.Bitmap
import android.graphics.Canvas
import androidx.activity.ComponentActivity
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.unit.dp
import androidx.test.core.app.ApplicationProvider
import app.helix.cinema.*
import app.helix.cinema.phone.*
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.io.File
import kotlin.test.assertTrue

/**
 * SYNTHETIC FIXTURES, test-only. Wave IX-Q: what an administrator and an ordinary member see of Home health on phone and tablet,
 * under Robolectric (a JVM simulation of Android, NOT an emulator and NOT a physical device). The native screen must be read-only.
 */
private val adminHealth = HomeHealth(
    HealthLevel.Attention, "2 things need a look", "1 needs action, 1 needs attention", "5 minutes ago",
    listOf(HealthCheck("Library roots", "All reachable"), HealthCheck("Backups", "No backup has been made")),
    listOf(
        HealthFinding("f1", "Library folder is not reachable", "Films", "Needs action", "action", false, false, false, "The folder for Films did not answer on the last check.", listOf("Not sure whether the drive is unplugged or renamed."), listOf("Check the drive is connected, then run the check again in Helix Control.")),
        HealthFinding("f2", "No backup exists", "This Home", "Needs attention", "attention", true, false, true, "Nothing has been backed up from this Home.", emptyList(), emptyList()),
    ),
)
private class FixtureAdmin(private val answer: Intel<HomeHealth>) : AdministrationSource { override suspend fun health() = answer }
private class AdminSource(private val d: DemoSource, override val administration: AdministrationSource) : CinemaSource by d

abstract class AdminShotBase {
    @get:Rule val rule = createAndroidComposeRule<ComponentActivity>()
    val outDir = File(System.getenv("SHOT_DIR") ?: "build/shots").also { it.mkdirs() }
    fun open(route: PhoneRoute, admin: AdministrationSource) {
        rule.mainClock.autoAdvance = false
        val src = AdminSource(DemoSource(ApplicationProvider.getApplicationContext()), admin); val platform = DemoPlatform(src)
        rule.setContent { CompositionLocalProvider(LocalArtSync provides true, LocalCinemaServices provides DemoServices) { platform.Provide { PhoneApp(src, PhoneNav(route), statusBarOverride = 30.dp) } } }
        settle()
    }
    fun settle() { repeat(6) { rule.mainClock.advanceTimeBy(300); rule.waitForIdle() } }
    fun shot(name: String) {
        val v = rule.activity.findViewById<android.view.View>(android.R.id.content)
        val bmp = Bitmap.createBitmap(v.width, v.height, Bitmap.Config.ARGB_8888); v.draw(Canvas(bmp))
        File(outDir, "$name.png").outputStream().use { bmp.compress(Bitmap.CompressFormat.PNG, 100, it) }
    }
    private val writeWords = Regex("(?i)\\b(run|acknowledge|snooze|resolve|restore|back ?up now|delete|clear|prune|rebuild|retry|approve|execute|schedule)\\b")
    /** Everything tappable on the screen: none of it may offer a maintenance or write action. */
    fun assertNoWriteActions() {
        val clickable = rule.onAllNodes(hasClickAction()).fetchSemanticsNodes()
        val labels = clickable.flatMap { n ->
            (n.config.getOrNull(SemanticsProperties.Text)?.map { it.text } ?: emptyList()) + listOfNotNull(n.config.getOrNull(SemanticsProperties.ContentDescription)?.joinToString())
        }
        assertTrue(labels.none { writeWords.containsMatchIn(it) }, "write-like controls found: $labels")
    }
}

@RunWith(RobolectricTestRunner::class) @GraphicsMode(GraphicsMode.Mode.NATIVE) @Config(sdk = [34], qualifiers = "w412dp-h892dp-xxhdpi")
class AdministrationPhoneShots : AdminShotBase() {
    @Test fun anAdministratorSeesTheHealthRowOnYouAndTheReadOnlySummary() {
        open(PhoneRoute.You, FixtureAdmin(Intel.Ok(adminHealth)))
        rule.onNodeWithText("Home health").assertExists(); shot("adm-ph-01-you")
        rule.onNodeWithText("Home health").performClick(); settle()
        rule.onNodeWithText("Helix Control · read only", ignoreCase = true).assertExists()
        rule.onNodeWithText("2 things need a look").assertExists()
        rule.onNodeWithText("Library folder is not reachable").assertExists()
        rule.onNodeWithText("Not sure whether the drive is unplugged or renamed.").assertExists()
        rule.onNodeWithText("To acknowledge, snooze, run a check or fix anything, open Helix Control on the web. This app only shows what the Home reports.").assertExists()
        shot("adm-ph-02-summary"); assertNoWriteActions()
    }
    @Test fun anOrdinaryMemberSeesNoHealthRowAndNoFindings() {
        open(PhoneRoute.You, FixtureAdmin(Intel.Off("Home health needs an administrator account.")))
        rule.onNodeWithText("Home health").assertDoesNotExist(); rule.onNodeWithText("Library folder is not reachable").assertDoesNotExist(); shot("adm-ph-03-member-you")
    }
    @Test fun aMemberWhoReachesTheScreenAnyWayGetsOnlyAnExplanationNeverFindings() {
        open(PhoneRoute.HomeHealth, FixtureAdmin(Intel.Off("Home health needs an administrator account.")))
        rule.onNodeWithText("Not available here").assertExists(); rule.onNodeWithText("Library folder is not reachable").assertDoesNotExist(); shot("adm-ph-04-member-direct")
    }
    @Test fun aHomeThatCannotBeReachedSaysSoAndNeverShowsAllClear() {
        open(PhoneRoute.HomeHealth, FixtureAdmin(Intel.Failed("The Home did not answer.")))
        rule.onNodeWithText("Couldn’t read your Home’s health").assertExists(); rule.onNodeWithText("Nothing is open.").assertDoesNotExist()
    }
    @Test fun aHomeThatHasNeverBeenCheckedIsUnknownNotHealthy() {
        open(PhoneRoute.HomeHealth, FixtureAdmin(Intel.Ok(HomeHealth(HealthLevel.Unknown, "Not checked yet", "No check has completed", null, emptyList(), emptyList()))))
        rule.onNodeWithText("Nothing is known yet, because no check has run.").assertExists(); rule.onNodeWithText("Nothing is open.").assertDoesNotExist()
    }
}

@RunWith(RobolectricTestRunner::class) @GraphicsMode(GraphicsMode.Mode.NATIVE) @Config(sdk = [34], qualifiers = "w1194dp-h834dp-xhdpi")
class AdministrationTabletShots : AdminShotBase() {
    @Test fun tabletLandscapeShowsTheSameReadOnlySummary() {
        open(PhoneRoute.HomeHealth, FixtureAdmin(Intel.Ok(adminHealth)))
        rule.onNodeWithText("Library folder is not reachable").assertExists(); rule.onNodeWithText("What each check reported", ignoreCase = true).assertExists(); shot("adm-t11l-01-summary"); assertNoWriteActions()
    }
}
