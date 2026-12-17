package app.helix.cinema

/**
 * Wave XI-C..F: member cultural experiences (phone and tablet), the native counterpart of the web Pathways, Cultural context,
 * published Constellation layer and Curator reasons. Rules every implementation keeps:
 *  - Text is what the publisher's verified package says. Nothing here generates, translates, scores or re-ranks it.
 *  - Availability is decided by the Home inside the member's own libraries and has three values only. A work the member
 *    cannot see is "Not in your libraries", whatever any other library holds.
 *  - While the Cultural Bridge is off every call is [Intel.Off] and the screens show nothing cultural at all.
 *  - URLs are descriptive. Only the member may open one, in their own browser; the app never requests them.
 */
enum class CulturalAvailability(val wire: String, val label: String) {
    Available("available", "In your Home"), Unknown("unknown", "Can’t tell right now"), NotInLibraries("not_in_libraries", "Not in your libraries");
    companion object { fun of(w: String?) = entries.firstOrNull { it.wire == w } ?: NotInLibraries }
}

/** "From Synthetic Publisher · updated 2026-12-02 · may be out of date". */
data class CulturalCredit(val producer: String, val statement: String, val asOf: String?, val mayBeOutdated: Boolean, val note: String, val outbound: OutboundLink?) {
    val line get() = listOfNotNull("From $producer", asOf?.take(10)?.let { "updated $it" }, if (mayBeOutdated) "may be out of date" else null).joinToString(" · ")
}
/** A link the member may open in their own browser. Only https is ever offered. */
data class OutboundLink(val url: String, val label: String) {
    val host get() = url.removePrefix("https://").substringBefore('/')
    companion object { fun of(url: String?, label: String): OutboundLink? = url?.takeIf { it.startsWith("https://") }?.let { OutboundLink(it, label) } }
}

data class PathwayInfo(val id: String, val title: String, val summary: String?, val difficulty: String?, val stops: Int)
data class CulturalHome(val credit: CulturalCredit, val pathways: List<PathwayInfo>)

sealed interface PathwayStop {
    val narration: String?
    /** [titleIds] are the member's own copies, resolved by the Home; empty unless [availability] is Available. */
    data class Work(val title: String, val year: Int?, val family: String, val availability: CulturalAvailability, val reason: String?, val titleIds: List<String>, override val narration: String?) : PathwayStop
    data class Entity(val id: String, val kind: String, val name: String, override val narration: String?) : PathwayStop
    data class Section(val title: String, override val narration: String?) : PathwayStop
    data class Note(override val narration: String) : PathwayStop
}
data class PathwayView(
    val id: String, val title: String, val summary: String?, val difficulty: String?, val stops: List<PathwayStop>,
    val stopCount: Int, val inYourLibraries: Int, val withdrawnStops: Int, val nextTitleId: String?, val programmeTitleIds: List<String>, val credit: CulturalCredit,
)

data class ClaimSource(val label: String, val type: String, val citation: String?, val link: OutboundLink?)
data class CulturalClaim(val text: String, val kind: String, val interpretive: Boolean, val confidence: String, val sources: List<ClaimSource>)
data class EntityRef(val id: String, val kind: String, val name: String, val predicate: String?)
data class RelatedWork(val title: String, val year: Int?, val family: String, val predicate: String, val creators: List<String>)
data class TitleContext(
    val workTitle: String, val year: Int?, val originalTitle: String?, val language: String?, val region: String?, val summary: String?,
    val altTitles: List<String>, val entities: List<EntityRef>, val claims: List<CulturalClaim>, val appearsIn: List<PathwayInfo>,
    val relatedElsewhere: List<RelatedWork>, val canReviewLink: Boolean, val credit: CulturalCredit,
)
data class EntityWork(val title: String, val year: Int?, val family: String, val predicate: String, val availability: CulturalAvailability, val titleIds: List<String>)
data class CulturalEntityView(val id: String, val kind: String, val name: String, val summary: String?, val claims: List<CulturalClaim>, val works: List<EntityWork>, val credit: CulturalCredit)

interface CulturalSource {
    suspend fun home(): Intel<CulturalHome>
    suspend fun pathway(id: String): Intel<PathwayView>
    suspend fun context(titleId: String, lang: String?): Intel<TitleContext>
    suspend fun entity(id: String): Intel<CulturalEntityView>
    suspend fun useInSuggestions(): Intel<Boolean>
    suspend fun setUseInSuggestions(on: Boolean): Intel<Boolean>
}

/** Hosts without a Home (design review builds): culture is honestly off. */
object NoCulture : CulturalSource {
    private val off = Intel.Off("Cultural context needs a Home with the Cultural Bridge turned on.")
    override suspend fun home() = off
    override suspend fun pathway(id: String) = off
    override suspend fun context(titleId: String, lang: String?) = off
    override suspend fun entity(id: String) = off
    override suspend fun useInSuggestions() = off
    override suspend fun setUseInSuggestions(on: Boolean) = off
}

object CulturalText {
    private val predicate = mapOf(
        "CREATED_BY" to "Created by", "SET_IN" to "Set in", "SET_DURING" to "Set during", "CREATED_DURING" to "Made during", "BELONGS_TO_REGION" to "Region",
        "BELONGS_TO_ERA" to "Era", "EXPRESSES_CURRENT" to "Current", "CONTAINS_MOTIF" to "Motif", "FEATURES_MOTIF" to "Motif", "ASSOCIATED_WITH" to "Associated with",
        "PRODUCED_BY" to "Produced by", "PUBLISHED_BY" to "Published by", "USES_FORM" to "Form", "ADAPTED_FROM" to "Adapted from", "ADAPTED_INTO" to "Adapted into",
        "TRANSLATED_FROM" to "Translated from", "PERFORMANCE_OF" to "Performance of", "REFERENCES" to "References", "RESPONDS_TO" to "Responds to",
        "INFLUENCED_BY" to "Influenced by", "SPIRITUAL_SUCCESSOR_TO" to "Successor to", "COLLECTS" to "Collects", "REMAKE_OF" to "Remake of",
        "CONTRASTS_WITH" to "Contrasts with", "ADJACENT_TO" to "Adjacent to",
    )
    /** Unknown values from a newer Home are shown plainly instead of failing. */
    fun predicate(p: String) = predicate[p.uppercase()] ?: p.replace('_', ' ').lowercase().replaceFirstChar { it.uppercase() }.ifBlank { "Related" }
    private val family = mapOf("LITERATURE" to "Book", "FILM_TV" to "Film or series", "VIDEO_GAME" to "Game", "SEQUENTIAL_ART" to "Comics", "VISUAL_ART" to "Art", "MUSIC" to "Music", "PERFORMANCE" to "Performance")
    fun family(f: String) = family[f] ?: "Work"
    fun claimLabel(c: CulturalClaim) = if (c.interpretive) "PUBLISHED INTERPRETATION" else "PUBLISHED FACT"
}
