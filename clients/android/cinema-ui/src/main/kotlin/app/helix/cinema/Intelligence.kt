package app.helix.cinema

/**
 * Wave VIII-Q: Helix Intelligence presentation contract (phone and tablet). Mirrors the web adapter's discovery calls.
 *
 * Rules that hold for every implementation:
 *  - The Home ranks, filters, classifies and explains. This contract carries those answers; nothing here re-ranks,
 *    re-filters or fabricates a relationship, and there is no native database of intelligence data.
 *  - Titles arrive as ids already resolvable through [CinemaSource.title]; permissions were applied by the Home.
 *  - Every call can be [Intel.Off] (the Home has the engine disabled, or this feature is not enabled), [Intel.Failed], or
 *    [Intel.Ok]. Nothing is guessed in place of a refusal.
 */
sealed interface Intel<out T> {
    data class Ok<T>(val value: T) : Intel<T>
    /** The engine, or this feature, is off on this Home (the Home answers 404), or the client is a review build. */
    data class Off(val why: String = OFF_TEXT) : Intel<Nothing>
    data class Failed(val why: String, val limited: Boolean = false, val ended: Boolean = false, val missing: Boolean = false) : Intel<Nothing>
    companion object { const val OFF_TEXT = "Helix Intelligence is not turned on for this Home. Search and your library work as before." }
}

/** What the Home advertises right now. [mode] is `lexical` while the engine is off. */
data class IntelCaps(val mode: String, val semantic: Boolean, val similar: Boolean, val constellations: Boolean, val curator: Boolean, val ask: Boolean) {
    val enabled get() = mode != "lexical"
    /** Meaning-based matching is offered only when the Home says it can do it now. */
    val canUseMeaning get() = mode == "hybrid" && semantic
    companion object { val OFF = IntelCaps("lexical", false, false, false, false, false) }
}

/** Discovery modes a member can choose. [Words] is strong lexical search; [Meaning] is hybrid and needs a model on the Home. */
enum class DiscoveryMode(val wire: String, val label: String) { Words("strong", "Words"), Meaning("hybrid", "Words and meaning") }

data class MatchWhy(val byWords: Boolean, val byMeaning: Boolean, val terms: List<String>, val fields: List<String>, val similarity: Double?, val sharedGenres: List<String>, val sharedPeople: List<String>)
data class DiscoveryHit(val titleId: String, val why: MatchWhy?, val reasons: List<AskReason> = emptyList())
data class DiscoveryResult(val hits: List<DiscoveryHit>, val total: Int, val degraded: String?, val method: String? = null, val understanding: SearchUnderstanding? = null)

/** One condition the Home understood from a search; [id] is what the member sends back to remove it. */
data class UnderstoodChip(val id: String, val kind: String, val label: String)
/** How the Home read a search. Only [intent] `discovery` carries conditions; a title or name search reads as before. */
data class SearchUnderstanding(
    val intent: String, val understood: List<UnderstoodChip>, val removed: List<String>, val unsupported: List<String>,
    val notices: List<String>, val relaxations: List<Pair<String, Int>>, val busy: Boolean = false,
) { val discovery get() = intent == "discovery" }
/** The member's edits to an interpreted search: removed conditions and adjusted years or length. */
data class SearchEdits(val drop: List<String> = emptyList(), val yearFrom: Int? = null, val yearTo: Int? = null, val minMinutes: Int? = null, val maxMinutes: Int? = null)

data class ThemeInfo(val id: String, val label: String, val definition: String, val count: Int)

/** Unknown: a value from a newer Home this client does not recognise (Wave XI-B). Shown plainly; never treated as a fact. */
enum class Provenance { Fact, Inferred, Similarity, Admin, Unknown }
data class Evidence(val field: String, val snippet: String)
data class ConstNode(val id: String, val type: String, val label: String, val year: Int?, val count: Int?, val definition: String?, val titleId: String?)
data class ConstEdge(val id: String, val from: String, val to: String, val relation: String, val provenance: Provenance, val band: String, val strength: Double, val explanation: String, val evidence: List<Evidence>)
data class ConstellationView(
    val focus: ConstNode, val nodes: List<ConstNode>, val edges: List<ConstEdge>, val notices: List<String>, val unavailable: List<String>,
    val truncated: Boolean, val titlesInScope: Int, val withThemes: Int,
    /** Wave XI-D: published works outside the member's libraries. Listed only, never drawn as titles; they open nothing. */
    val published: List<PublishedWork> = emptyList(),
)
/** A public work outside the member's libraries named by a published relationship to a title on the map. */
data class PublishedWork(val label: String, val year: Int?, val family: String, val availability: CulturalAvailability, val relation: String, val toTitle: String)

data class Pick(val titleId: String, val reason: String, val inferred: Boolean, val evidence: List<Evidence>, val published: List<String> = emptyList())
data class CuratorView(val consent: Boolean, val basis: String, val notices: List<String>, val picks: List<Pick>, val overlooked: List<Pick>, val publishedBy: String? = null)
data class Weighted(val label: String, val weight: Double)
data class ProfileView(val themes: List<Weighted>, val genres: List<Weighted>, val creators: List<Weighted>, val basedOnTitles: Int)
data class ProgrammeEntry(val titleId: String, val minutes: Int)
data class ProgrammeView(val themeId: String, val themeLabel: String, val basis: String, val totalMinutes: Int, val entries: List<ProgrammeEntry>, val notices: List<String>)

data class AskReason(val text: String, val inferred: Boolean, val evidence: List<Evidence>)
data class AskResult(val titleId: String, val reasons: List<AskReason>)
data class AskView(
    val conversationId: String, val turn: Int, val summary: String, val understood: List<String>, val unsupported: List<String>,
    val matches: List<AskResult>, val total: Int, val relaxations: List<Pair<String, Int>>, val notices: List<String>,
)

interface IntelligenceSource {
    suspend fun capabilities(): Intel<IntelCaps>
    suspend fun discover(query: String, mode: DiscoveryMode): Intel<DiscoveryResult>
    /** Search that lets the Home read a discovery request with the Ask planner. Hosts without it search words, as before. */
    suspend fun interpretedSearch(query: String, mode: DiscoveryMode, edits: SearchEdits): Intel<DiscoveryResult> = discover(query, mode)
    suspend fun similar(titleId: String): Intel<DiscoveryResult>
    suspend fun themes(): Intel<List<ThemeInfo>>
    suspend fun constellation(focus: String): Intel<ConstellationView>
    suspend fun curator(): Intel<CuratorView>
    suspend fun setCuratorConsent(enabled: Boolean): Intel<Boolean>
    suspend fun curatorProfile(): Intel<ProfileView?>
    suspend fun resetCuratorProfile(): Intel<Unit>
    suspend fun programme(themeId: String?, minutes: Int?): Intel<ProgrammeView>
    suspend fun saveProgramme(name: String, titleIds: List<String>): Intel<Unit>
    suspend fun ask(query: String, conversationId: String?): Intel<AskView>
    suspend fun endAsk(conversationId: String)
}

/** Default for hosts without a Home behind them (design review builds): everything is honestly off, nothing is fabricated. */
object NoIntelligence : IntelligenceSource {
    private val off = Intel.Off("Intelligence needs a Home. This build has none connected.")
    override suspend fun capabilities(): Intel<IntelCaps> = Intel.Ok(IntelCaps.OFF)
    override suspend fun discover(query: String, mode: DiscoveryMode) = off
    override suspend fun similar(titleId: String) = off
    override suspend fun themes() = off
    override suspend fun constellation(focus: String) = off
    override suspend fun curator() = off
    override suspend fun setCuratorConsent(enabled: Boolean) = off
    override suspend fun curatorProfile() = off
    override suspend fun resetCuratorProfile() = off
    override suspend fun programme(themeId: String?, minutes: Int?) = off
    override suspend fun saveProgramme(name: String, titleIds: List<String>) = off
    override suspend fun ask(query: String, conversationId: String?) = off
    override suspend fun endAsk(conversationId: String) {}
}

/** Plain-language text the Home's notice and unsupported codes stand for. Same wording as the web client. */
object IntelText {
    val relation = mapOf(
        "theme" to "Theme", "creator" to "Creator", "shared_theme" to "Shared theme", "shared_creator" to "Same creator", "collaboration" to "Same cast",
        "similar" to "Similar meaning", "contrast" to "Different treatment", "co_theme" to "Appears with",
    )
    fun relationLabel(code: String) = relation[code] ?: code.replace('_', ' ').replaceFirstChar { it.uppercase() }
    fun provenance(p: Provenance) = when (p) { Provenance.Fact -> "FACT"; Provenance.Inferred -> "INFERRED"; Provenance.Similarity -> "SIMILARITY"; Provenance.Admin -> "ADMIN-CONFIRMED"; Provenance.Unknown -> "UNRECOGNISED" }
    fun provenanceLong(p: Provenance) = when (p) {
        Provenance.Fact -> "Catalogue fact: read directly from stored credits."
        Provenance.Inferred -> "Inferred from wording in the stored metadata. It can be wrong; the evidence is what it rests on."
        Provenance.Similarity -> "A similarity score from the local model. It suggests; it does not state a fact."
        Provenance.Admin -> "An administrator reviewed and confirmed this connection."
        Provenance.Unknown -> "This app does not recognise how this connection was made, so it makes no claim about it."
    }
    val constellationNotice = mapOf(
        "sparse_metadata" to "This title has little description or genre data, so few connections can be drawn. Helix does not guess to fill the gap.",
        "index_warming" to "Helix is still reading part of your library. More connections may appear shortly.",
        "no_connections" to "No connections found among the titles you can see.",
    )
    val curatorNotice = mapOf(
        "consent_off" to "Helix is not using your viewing history. These are starting points from your library. Turn on personal suggestions to get picks tuned to you.",
        "no_history_yet" to "You have not watched enough yet for personal picks. These are starting points from your library.",
        "index_warming" to "Helix is still reading part of your library. Suggestions may improve shortly.",
        "nothing_to_suggest" to "Nothing to suggest yet.",
        "not_enough_titles" to "There are not enough titles on this theme to fill that time.",
    )
    val askNotice = mapOf(
        "similar_not_found" to "I could not find that title in the libraries you can see, so I did not look for similar ones.",
        "personal_needs_consent" to "Personal taste is off. Turn on personal suggestions in Personal Curator to use it here.",
        "nothing_to_look_for" to "Try a theme, a genre, a year, a creator, a length, or “like” and a title.",
        "index_warming" to "Helix is still reading part of your library, so some titles may be missing for now.",
        "runtime_known_only" to "Length filters only include titles whose length is known.",
    )
    val unsupported = mapOf(
        "mood" to "mood or feeling", "country" to "country of origin", "language" to "spoken language",
        "cinematic_tradition" to "cinematic tradition", "narrative_structure" to "narrative structure", "awards" to "awards",
    )
    /** Codes about an exclusion, not about metadata the library lacks. Same wording as the web client. */
    val exclusionNotes = mapOf(
        "exclusion" to "I could not match part of what you asked to leave out to a genre or theme, so nothing was removed for it and I added no meaning-based results.",
        "genre_gaps" to "Some titles list no genre, so I left them out rather than risk showing something you asked to exclude.",
    )
    fun missing(codes: List<String>) = codes.filter { it !in exclusionNotes }
    fun exclusionLines(codes: List<String>) = codes.mapNotNull { exclusionNotes[it] }
    fun degraded(code: String?) = when (code) {
        null, "" -> null
        "semantic_unavailable" -> "Matching by meaning is not available right now, so these are word matches."
        "semantic_busy" -> "Matching by meaning is busy, so these are word matches."
        "semantic_loading" -> "Matching by meaning is starting up, so these are word matches for now."
        "semantic_failed" -> "Matching by meaning did not complete, so these are word matches."
        else -> "Matching by meaning fell back to word matches."
    }
    val ASK_EXAMPLES = listOf("Dramas about grief under two hours", "Something like a title I loved, not seen yet", "Crime films from the 1990s", "Films about loneliness in space")

    fun matchLine(w: MatchWhy?): String? {
        if (w == null) return null
        val parts = mutableListOf<String>()
        if (w.byWords) parts += if (w.terms.isNotEmpty()) "Matched ${w.terms.joinToString(", ") { "“$it”" }}" + (if (w.fields.isNotEmpty()) " in ${w.fields.joinToString(", ") { fieldLabel(it) }}" else "") else "Matched your words"
        if (w.byMeaning) parts += "Close in meaning (inferred by the local model)"
        if (parts.isEmpty() && (w.sharedGenres.isNotEmpty() || w.sharedPeople.isNotEmpty())) parts += "Shares " + (w.sharedGenres + w.sharedPeople).joinToString(", ")
        return parts.joinToString(". ").ifBlank { null }
    }
    fun fieldLabel(f: String) = when (f) { "title" -> "title"; "originalTitle" -> "original title"; "overview" -> "description"; "genres" -> "genres"; "credits" -> "credits"; else -> f }
    fun pickReason(kind: String, themeLabel: String?, name: String?, genre: String?, because: List<String>, days: Int?, matched: String?): String {
        val watched = if ((kind == "theme" || kind == "creator") && because.isNotEmpty()) " You watched ${because.joinToString(" and ")}." else ""
        return when (kind) {
            "theme" -> "Matches a theme you return to: ${themeLabel ?: "a theme"}.$watched"
            "creator" -> "From ${name ?: "a creator"}, whose work you have watched.$watched"
            "genre" -> "Fits the ${genre ?: "genre"} you often watch."
            else -> "Added ${days ?: 0} days ago and never started. Matches ${matched ?: "your taste"}."
        }
    }
}
