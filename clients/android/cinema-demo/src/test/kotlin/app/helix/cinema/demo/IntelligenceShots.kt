package app.helix.cinema.demo

import android.graphics.Bitmap
import android.graphics.Canvas
import androidx.activity.ComponentActivity
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.unit.dp
import androidx.test.core.app.ApplicationProvider
import app.helix.cinema.*
import app.helix.cinema.phone.*
import org.junit.Rule
import org.junit.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.io.File

/**
 * SYNTHETIC FIXTURES. Test-only (never packaged): they stand in for a Home so the intelligence screens can be rendered
 * and asserted on the JVM. They reuse the review catalogue's titles and say nothing about real retrieval quality.
 */
class FixtureIntelligence(
    private val caps: IntelCaps = IntelCaps("hybrid", true, true, true, true, true),
    private val consent: Boolean = true,
) : IntelligenceSource {
    private val ev = listOf(Evidence("overview", "keeps the harbour light burning long after the funeral"))
    override suspend fun capabilities(): Intel<IntelCaps> = Intel.Ok(caps)
    override suspend fun discover(query: String, mode: DiscoveryMode): Intel<DiscoveryResult> = Intel.Ok(DiscoveryResult(
        listOf(
            DiscoveryHit("glasshouse", MatchWhy(true, false, listOf(query), listOf("title"), null, emptyList(), emptyList())),
            DiscoveryHit("harbour", MatchWhy(false, mode == DiscoveryMode.Meaning, emptyList(), emptyList(), 0.71, emptyList(), emptyList())),
        ), 2, if (mode == DiscoveryMode.Meaning && !caps.canUseMeaning) "semantic_unavailable" else null))
    /** Every interpreted request the screen sent, so tests can assert on removals and adjustments. */
    val interpreted = mutableListOf<Pair<String, SearchEdits>>()
    override suspend fun interpretedSearch(query: String, mode: DiscoveryMode, edits: SearchEdits): Intel<DiscoveryResult> {
        interpreted += query to edits
        if (!query.contains(' ')) return discover(query, mode).let { r -> if (r is Intel.Ok) Intel.Ok(r.value.copy(understanding = SearchUnderstanding("known_item", emptyList(), emptyList(), emptyList(), emptyList(), emptyList()))) else r }
        val all = listOf(UnderstoodChip("theme:grief", "theme", "Grief and loss"), UnderstoodChip("genre:Drama", "genre", "Drama"), UnderstoodChip("year", "year", "1990–1999"), UnderstoodChip("exclude-genre:War", "exclude", "Without War"))
        val shown = all.filterNot { it.id in edits.drop }
        return Intel.Ok(DiscoveryResult(listOf(
            DiscoveryHit("harbour", null, listOf(AskReason("Genre: Television drama.", false, emptyList()), AskReason("Tagged “Grief and loss”, inferred from its description.", true, ev))),
            DiscoveryHit("nightbus", null, listOf(AskReason("Genre: Drama.", false, emptyList()))),
        ), 2, null, understanding = SearchUnderstanding("discovery", shown, edits.drop, listOf("mood", "country") + (if (query.contains("clowns")) listOf("exclusion", "genre_gaps") else emptyList()), listOf("runtime_known_only"), emptyList())))
    }
    override suspend fun similar(titleId: String): Intel<DiscoveryResult> = Intel.Ok(DiscoveryResult(listOf(DiscoveryHit("nightbus", MatchWhy(false, false, emptyList(), emptyList(), null, listOf("Drama"), listOf("Ann Lee")))), 1, null, "metadata"))
    override suspend fun themes(): Intel<List<ThemeInfo>> = Intel.Ok(listOf(ThemeInfo("grief", "Grief and loss", "Stories about mourning and recovery.", 4), ThemeInfo("isolation", "Isolation", "People far from others.", 3)))
    override suspend fun constellation(focus: String): Intel<ConstellationView> {
        val f = ConstNode("theme:grief", "theme", "Grief and loss", null, 4, "Stories about mourning and recovery.", null)
        val ids = listOf("harbour", "nightbus", "glasshouse", "perihelion", "meridian", "ledger")
        val nodes = ids.map { ConstNode(it, "title", it.replaceFirstChar { c -> c.uppercase() }, 2020, null, null, it) } + ConstNode("creator:ann lee", "creator", "Ann Lee", null, 2, null, null)
        val edges = ids.mapIndexed { i, id -> ConstEdge("e$i", f.id, id, "theme", if (i % 3 == 0) Provenance.Admin else Provenance.Inferred, if (i < 3) "strong" else "moderate", 1.0 - i * .1, "Wording in this title’s description points to “Grief and loss” (inferred).", ev) } +
            ConstEdge("ec", f.id, "creator:ann lee", "creator", Provenance.Fact, "strong", .95, "Directed two titles on this theme.", emptyList())
        return Intel.Ok(ConstellationView(f, nodes, edges, listOf("index_warming"), listOf("mood"), false, 40, 12))
    }
    override suspend fun curator(): Intel<CuratorView> = Intel.Ok(CuratorView(consent, if (consent) "history" else "catalog", if (consent) emptyList() else listOf("consent_off"),
        listOf(Pick("harbour", "Matches a theme you return to: Grief and loss. You watched Night Bus.", true, ev), Pick("glasshouse", "Fits the Drama you often watch.", false, emptyList())),
        listOf(Pick("meridian", "Added 90 days ago and never started. Matches Drama.", false, emptyList()))))
    override suspend fun setCuratorConsent(enabled: Boolean): Intel<Boolean> = Intel.Ok(enabled)
    override suspend fun curatorProfile(): Intel<ProfileView?> = Intel.Ok(if (consent) ProfileView(listOf(Weighted("Grief and loss", .8)), listOf(Weighted("Drama", .7)), listOf(Weighted("Ann Lee", .5)), 12) else null)
    override suspend fun resetCuratorProfile(): Intel<Unit> = Intel.Ok(Unit)
    override suspend fun programme(themeId: String?, minutes: Int?): Intel<ProgrammeView> = Intel.Ok(ProgrammeView("grief", "Grief and loss", "catalog", 280, listOf(ProgrammeEntry("harbour", 100), ProgrammeEntry("nightbus", 95), ProgrammeEntry("glasshouse", 85)), emptyList()))
    override suspend fun saveProgramme(name: String, titleIds: List<String>): Intel<Unit> = Intel.Ok(Unit)
    override suspend fun ask(query: String, conversationId: String?): Intel<AskView> = Intel.Ok(AskView("c1", 1, "Found 2 of 4 dramas about grief under two hours.", listOf("Grief and loss", "Drama", "Under 2 hours"), listOf("mood"),
        listOf(AskResult("harbour", listOf(AskReason("Its description is about grief and loss.", true, ev), AskReason("Genre: Drama.", false, emptyList()))), AskResult("nightbus", listOf(AskReason("Runs 95 minutes.", false, emptyList())))),
        4, listOf("under two hours" to 9), listOf("runtime_known_only")))
    override suspend fun endAsk(conversationId: String) {}
}

private class IntelSource(private val d: DemoSource, override val intelligence: IntelligenceSource) : CinemaSource by d

abstract class IntelShotBase {
    @get:Rule val rule = createAndroidComposeRule<ComponentActivity>()
    val outDir = File(System.getenv("SHOT_DIR") ?: "build/shots").also { it.mkdirs() }
    fun open(route: PhoneRoute, intel: IntelligenceSource = FixtureIntelligence()) {
        rule.mainClock.autoAdvance = false
        val src = IntelSource(DemoSource(ApplicationProvider.getApplicationContext()), intel); val platform = DemoPlatform(src)
        rule.setContent { CompositionLocalProvider(LocalArtSync provides true, LocalCinemaServices provides DemoServices) { platform.Provide { PhoneApp(src, PhoneNav(route), statusBarOverride = 30.dp) } } }
        settle()
    }
    /** Fixture answers arrive on coroutines: advance the test clock until they have been drawn. */
    fun settle() { repeat(6) { rule.mainClock.advanceTimeBy(300); rule.waitForIdle() } }
    fun shot(name: String) {
        val v = rule.activity.findViewById<android.view.View>(android.R.id.content)
        val bmp = Bitmap.createBitmap(v.width, v.height, Bitmap.Config.ARGB_8888); v.draw(Canvas(bmp))
        File(outDir, "$name.png").outputStream().use { bmp.compress(Bitmap.CompressFormat.PNG, 100, it) }
    }
}

@RunWith(RobolectricTestRunner::class) @GraphicsMode(GraphicsMode.Mode.NATIVE) @Config(sdk = [34], qualifiers = "w412dp-h892dp-xxhdpi")
class IntelligencePhoneShots : IntelShotBase() {
    @Test fun exploreShortcutsAppearOnlyWhenTheHomeOffersThem() { open(PhoneRoute.Explore()); rule.onNodeWithText("Ask Helix").assertExists(); rule.onNodeWithText("Constellations").assertExists(); rule.onNodeWithText("Personal Curator").assertExists(); shot("in-ph-01-explore") }
    @Test fun exploreIsClassicWhenIntelligenceIsOff() { open(PhoneRoute.Explore("glass"), FixtureIntelligence(IntelCaps.OFF)); rule.onNodeWithText("Ask Helix").assertDoesNotExist(); rule.onNodeWithText("SEARCH BY").assertDoesNotExist() }
    @Test fun discoveryExplainsEveryMatch() {
        open(PhoneRoute.Explore("glass")); rule.onNodeWithText("SEARCH BY").assertExists()
        rule.onNodeWithText("Matched “glass” in title").assertExists(); rule.onNodeWithText("Close in meaning (inferred by the local model)").assertExists(); shot("in-ph-02-discovery")
    }
    @Test fun meaningIsDisabledAndSaidSoWhenNoModelIsAvailable() {
        open(PhoneRoute.Explore("glass"), FixtureIntelligence(IntelCaps("strong", false, true, true, true, true)))
        rule.onNodeWithContentDescription("Words and meaning").assertIsNotEnabled()
        rule.onNodeWithText("Matching by meaning is not available on this Home right now. Words search is working.").assertExists(); shot("in-ph-03-discovery-no-model")
    }
    @Test fun searchSaysWhenAnExclusionCouldNotBeReadAndWhenTitlesCouldNotBeChecked() {
        val fx = FixtureIntelligence(); open(PhoneRoute.Explore("grief films without clowns"), fx)
        rule.onNodeWithText("I could not match part of what you asked to leave out to a genre or theme, so nothing was removed for it and I added no meaning-based results.").assertExists()
        rule.onNodeWithText("Some titles list no genre, so I left them out rather than risk showing something you asked to exclude.").assertExists()
        rule.onNodeWithText("Not used: mood or feeling, country of origin. Your libraries don’t record these, so Helix doesn’t guess.").assertExists()
    }
    @Test fun searchShowsWhatItUnderstoodAndEveryConditionCanBeRemoved() {
        val fx = FixtureIntelligence(); open(PhoneRoute.Explore("cozy grief dramas from the 1990s from japan without war"), fx)
        rule.onNodeWithContentDescription("What Helix understood").assertExists()
        listOf("Grief and loss", "Drama", "1990–1999", "Without War").forEach { rule.onNodeWithText(it).assertExists() }
        rule.onNodeWithText("Not used: mood or feeling, country of origin. Your libraries don’t record these, so Helix doesn’t guess.").assertExists()
        rule.onNodeWithText("Genre: Television drama. · Tagged “Grief and loss”, inferred from its description. (inferred)").assertExists()
        shot("in-ph-12-interpreted-search")
        rule.onNodeWithContentDescription("Remove Drama").performClick(); settle()
        assertEquals(listOf("genre:Drama"), fx.interpreted.last().second.drop)
        rule.onNodeWithText("Drama").assertDoesNotExist(); rule.onNodeWithContentDescription("Put back Drama").assertExists()
        rule.onNodeWithContentDescription("Change 1990–1999").performClick(); settle()
        rule.onNodeWithContentDescription("From year").performTextInput("1985"); rule.onNodeWithText("Apply").performClick(); settle()
        assertEquals(1985, fx.interpreted.last().second.yearFrom); assertEquals(null, fx.interpreted.last().second.yearTo)
        rule.onNodeWithContentDescription("Put back Drama").performClick(); settle()
        assertEquals(emptyList(), fx.interpreted.last().second.drop)
    }
    @Test fun searchCanUseTheWordsInsteadOrContinueInAsk() {
        val fx = FixtureIntelligence(); open(PhoneRoute.Explore("grief dramas from the 1990s"), fx)
        val before = fx.interpreted.size
        rule.onNodeWithText("Search these words instead").performClick(); settle()
        assertEquals(before, fx.interpreted.size, "words-only search does not interpret")
        rule.onNodeWithContentDescription("What Helix understood").assertDoesNotExist(); rule.onNodeWithText("Read it as a request again").performClick(); settle()
        rule.onNodeWithText("Continue in Ask Helix").performClick(); settle()
        rule.onNodeWithText("grief dramas from the 1990s").assertExists()
    }
    @Test fun aTitleSearchLooksAsBefore() {
        open(PhoneRoute.Explore("glass")); rule.onNodeWithContentDescription("What Helix understood").assertDoesNotExist(); rule.onNodeWithText("Matched “glass” in title").assertExists()
    }
    @Test fun withoutAskSearchIsNotInterpreted() {
        val fx = FixtureIntelligence(IntelCaps("strong", false, true, true, true, false)); open(PhoneRoute.Explore("grief dramas from the 1990s"), fx)
        assertTrue(fx.interpreted.isEmpty()); rule.onNodeWithContentDescription("What Helix understood").assertDoesNotExist()
    }
    @Test fun themes() { open(PhoneRoute.Themes); rule.onNodeWithText("Grief and loss").assertExists(); shot("in-ph-04-themes") }
    @Test fun constellationListShowsProvenanceAndEvidenceOnSelect() {
        open(PhoneRoute.Constellation("theme:grief"))
        rule.onAllNodesWithText("INFERRED").assertCountEquals(4); rule.onAllNodesWithText("ADMIN-CONFIRMED").assertCountEquals(2); rule.onNodeWithText("FACT").assertExists()
        rule.onNodeWithText("Not available from this library’s metadata: mood.", substring = true).assertExists(); shot("in-ph-05-constellation-list")
        rule.onAllNodesWithText("Harbour", substring = true)[0].performClick(); settle(); rule.onNodeWithText("INSPECTOR").assertExists(); rule.onNodeWithText("Open title").assertExists(); shot("in-ph-06-constellation-inspector")
    }
    @Test fun constellationMapHasATextAlternative() { open(PhoneRoute.Constellation("theme:grief")); rule.onNodeWithText("Map").performClick(); settle(); rule.onNodeWithContentDescription("Map of 7 connections to Grief and loss. The list view has the same connections as text.").assertExists(); shot("in-ph-07-constellation-map") }
    @Test fun curatorWithConsent() { open(PhoneRoute.Curator); rule.onNodeWithText("Turn off and delete").assertExists(); rule.onNodeWithText("Reset what Helix learned").assertExists(); rule.onNodeWithText("Overlooked in your library", ignoreCase = true).assertExists(); shot("in-ph-08-curator") }
    @Test fun curatorWithoutConsentUsesNoHistory() { open(PhoneRoute.Curator, FixtureIntelligence(consent = false)); rule.onNodeWithText("Turn on").assertExists(); rule.onNodeWithText("Reset what Helix learned").assertDoesNotExist(); rule.onNodeWithText("Starting points", ignoreCase = true).assertExists(); shot("in-ph-09-curator-off") }
    @Test fun askShowsFactsInferencesAndWhatCannotBeAnswered() {
        open(PhoneRoute.Ask()); rule.onNodeWithText("Dramas about grief under two hours").assertExists()
        rule.onNodeWithContentDescription("Ask Helix").performTextInput("sad dramas about grief under two hours"); rule.onNodeWithText("Ask").performClick(); settle()
        rule.onNodeWithText("Helix cannot answer by mood or feeling: the library does not store it, so it was not guessed.").assertExists()
        rule.onAllNodesWithText("INFERRED").assertCountEquals(1); rule.onAllNodesWithText("FACT").assertCountEquals(2); shot("in-ph-10-ask")
    }
    @Test fun everythingIsHonestlyOffWhenTheHomeHasItOff() { open(PhoneRoute.Ask(), FixtureIntelligence(IntelCaps.OFF)); rule.onNodeWithText("Ask Helix is off").assertExists() }
    @Test fun curatorIsOffToo() { open(PhoneRoute.Curator, FixtureIntelligence(IntelCaps.OFF)); rule.onNodeWithText("Personal Curator is off").assertExists() }
}

@RunWith(RobolectricTestRunner::class) @GraphicsMode(GraphicsMode.Mode.NATIVE) @Config(sdk = [34], qualifiers = "w1194dp-h834dp-xhdpi")
class IntelligenceTabletShots : IntelShotBase() {
    @Test fun constellationMapWithInspectorBeside() { open(PhoneRoute.Constellation("theme:grief")); rule.onAllNodesWithText("Map")[0].performClick(); settle(); shot("in-t11l-01-constellation-map"); rule.onAllNodesWithText("List")[0].performClick(); settle(); rule.onAllNodesWithText("Harbour", substring = true)[0].performClick(); settle(); rule.onNodeWithText("INSPECTOR").assertExists(); shot("in-t11l-05-constellation-list-inspector") }
    @Test fun discoveryOnTablet() { open(PhoneRoute.Explore("glass")); shot("in-t11l-02-discovery") }
    @Test fun interpretedSearchOnTablet() {
        val fx = FixtureIntelligence(); open(PhoneRoute.Explore("cozy grief dramas from the 1990s without war"), fx)
        rule.onNodeWithContentDescription("What Helix understood").assertExists(); rule.onNodeWithContentDescription("Remove Without War").performClick(); settle()
        assertEquals(listOf("exclude-genre:War"), fx.interpreted.last().second.drop); shot("in-t11l-06-interpreted-search")
    }
    @Test fun curatorOnTablet() { open(PhoneRoute.Curator); shot("in-t11l-03-curator") }
    @Test fun askOnTablet() { open(PhoneRoute.Ask()); shot("in-t11l-04-ask") }
}

@RunWith(RobolectricTestRunner::class) @GraphicsMode(GraphicsMode.Mode.NATIVE) @Config(sdk = [34], qualifiers = "w834dp-h1194dp-xhdpi")
class IntelligenceTabletPortraitShots : IntelShotBase() {
    @Test fun constellationList() { open(PhoneRoute.Constellation("theme:grief")); shot("in-t11p-01-constellation") }
    @Test fun detailHasSimilarTitlesAndConnections() { open(PhoneRoute.Detail("harbour")); rule.onNodeWithText("Explore connections").assertExists(); shot("in-t11p-02-detail") }
}
