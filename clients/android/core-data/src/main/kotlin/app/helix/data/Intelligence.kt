package app.helix.data

import kotlinx.serialization.Serializable

/**
 * Wave VIII-Q: wire types for Helix Intelligence (docs/wave-viii/NATIVE_API.md). They mirror the web client's
 * `packages/frontend/src/api/{library,constellation,curator,ask}.ts` field for field; every field the Home may omit
 * has a default so an older or newer Home never breaks decoding. The Home decides what is visible, ranks, explains and
 * classifies: nothing in this file or its callers re-ranks, re-filters or invents a connection.
 */

/** `GET /api/v1/discover/capabilities`. `mode` is `lexical` while the engine is off. */
@Serializable data class DiscoveryCaps(
    val mode: String = "lexical", val semantic: Boolean = false, val similar: Boolean = false,
    val constellations: Boolean = false, val curator: Boolean = false, val ask: Boolean = false,
)

@Serializable data class SharedFacts(val genres: List<String> = emptyList(), val people: List<String> = emptyList())
/** Why an item matched (`explain=1`, similar titles). `text` = your words; `meaning` = a model's inference. */
@Serializable data class ItemWhy(
    val by: List<String> = emptyList(), val terms: List<String> = emptyList(), val fields: List<String> = emptyList(),
    val similarity: Double? = null, val method: String? = null, val shared: SharedFacts? = null,
)
@Serializable data class ExplainedSearch(
    val items: List<ItemCardWithWhy> = emptyList(), val total: Int = 0, val degraded: String? = null,
    /** Interpreted search (`interpret=1`): how the Home read the query, and for a discovery request what it understood. */
    val intent: String? = null, val interpretation: SearchInterpretationDto? = null, val interpretDegraded: String? = null,
)
@Serializable data class SearchChipDto(val id: String, val kind: String = "", val label: String = "")
@Serializable data class SearchInterpretationDto(
    val intent: String = "discovery", val summary: String = "", val understood: List<SearchChipDto> = emptyList(), val removed: List<String> = emptyList(),
    val unsupported: List<String> = emptyList(), val notices: List<String> = emptyList(), val relaxations: List<AskRelaxation> = emptyList(),
)
@Serializable data class SimilarResult(val items: List<ItemCardWithWhy> = emptyList(), val method: String? = null)

/** `ItemCard` plus the optional `why`. Fields are repeated rather than inherited so the card type stays final. */
@Serializable data class ItemCardWithWhy(
    val id: String, val kind: String, val title: String, val year: Int? = null, val overview: String? = null,
    val libraryId: String? = null, val parentId: String? = null, val seasonNumber: Int? = null, val episodeNumber: Int? = null,
    val episodeTitle: String? = null, val runtimeSeconds: Int? = null, val contentRating: String? = null,
    val posterUrl: String? = null, val backdropUrl: String? = null, val genres: List<String> = emptyList(),
    val addedAt: String? = null, val available: Boolean = true, val remote: Boolean = false,
    val progress: Progress? = null, val alsoOn: List<String> = emptyList(), val why: ItemWhy? = null,
    /** Interpreted search only: one line per understood condition, labelled fact or inferred. */
    val reasons: List<AskWhy> = emptyList(),
) {
    fun card() = ItemCard(id, kind, title, year, overview, libraryId, parentId, seasonNumber, episodeNumber, episodeTitle, runtimeSeconds, contentRating, posterUrl, backdropUrl, genres, addedAt, available, remote, progress, alsoOn)
}

// ── Media Constellations ────────────────────────────────────────────────────────────────────────
@Serializable data class GraphNode(val id: String, val type: String, val label: String, val year: Int? = null, val kind: String? = null, val count: Int? = null, val definition: String? = null)
@Serializable data class EdgeEvidence(val itemId: String? = null, val field: String = "", val snippet: String = "")
@Serializable data class GraphEdge(
    val id: String, val from: String, val to: String, val relation: String, val provenance: String, val strength: Double = 0.0,
    val band: String = "weak", val explanation: String = "", val evidence: List<EdgeEvidence> = emptyList(),
)
@Serializable data class Coverage(val titlesInScope: Int = 0, val classified: Int = 0, val withThemes: Int = 0)
@Serializable data class ConstellationDto(
    val focus: GraphNode, val nodes: List<GraphNode> = emptyList(), val edges: List<GraphEdge> = emptyList(), val items: List<ItemCard> = emptyList(),
    val coverage: Coverage = Coverage(), val notices: List<String> = emptyList(), val unavailable: List<String> = emptyList(),
    val truncated: Boolean = false, val taxonomyVersion: Int = 0,
    /** Wave XI-D: published works outside the member's libraries, linked only through culturalEdges. */
    val culturalNodes: List<CulturalNodeDto> = emptyList(),
    val culturalEdges: List<CulturalEdgeDto> = emptyList(),
)
@Serializable data class ThemeEntry(val id: String, val label: String, val definition: String = "", val count: Int = 0)
@Serializable data class ThemesDto(val themes: List<ThemeEntry> = emptyList())

// ── Personal Curator ────────────────────────────────────────────────────────────────────────────
@Serializable data class BecauseTitle(val id: String, val title: String)
@Serializable data class PickReasonDto(
    val kind: String, val themeId: String? = null, val themeLabel: String? = null, val name: String? = null, val genre: String? = null,
    val becauseTitles: List<BecauseTitle> = emptyList(), val addedDaysAgo: Int? = null, val matched: String? = null,
)
@Serializable data class PickDto(val mediaItemId: String, val score: Double = 0.0, val reason: PickReasonDto, val truth: String = "inferred", val evidence: List<EdgeEvidence> = emptyList(),
    /** Wave XI-E: published reasons, present only while the Bridge and the member's switch are on. */
    val published: List<PublishedReasonDto> = emptyList())
@Serializable data class CuratorDto(
    val consent: Boolean = false, val basis: String = "catalog", val notices: List<String> = emptyList(),
    val picks: List<PickDto> = emptyList(), val overlooked: List<PickDto> = emptyList(), val items: List<ItemCard> = emptyList(),
    val publishedBy: String? = null,
)
@Serializable data class WeightedTheme(val id: String, val label: String, val weight: Double = 0.0)
@Serializable data class WeightedName(val name: String, val weight: Double = 0.0)
@Serializable data class ProfileSummaryDto(
    val themes: List<WeightedTheme> = emptyList(), val genres: List<WeightedName> = emptyList(), val creators: List<WeightedName> = emptyList(), val basedOnTitles: Int = 0,
)
@Serializable data class ProfileDto(val consent: Boolean = false, val profile: ProfileSummaryDto? = null)
@Serializable data class ConsentDto(val consent: Boolean = false)
@Serializable data class ResetDto(val reset: Boolean = false)
@Serializable data class ConsentBody(val enabled: Boolean)
@Serializable data class ProgrammeBody(val themeId: String? = null, val minutes: Int? = null, val count: Int? = null)
@Serializable data class ProgrammeItem(val mediaItemId: String, val minutes: Int = 0, val evidence: List<EdgeEvidence> = emptyList())
@Serializable data class ProgrammeDto(
    val themeId: String = "", val themeLabel: String = "", val basis: String = "catalog", val totalMinutes: Int = 0,
    val items: List<ProgrammeItem> = emptyList(), val notices: List<String> = emptyList(), val cards: List<ItemCard> = emptyList(),
)
@Serializable data class NewCollectionBody(val name: String, val kind: String = "manual", val visibility: String = "private")
@Serializable data class CreatedId(val id: String)
@Serializable data class AddItemBody(val media_item_id: String)

// ── Ask Helix ───────────────────────────────────────────────────────────────────────────────────
@Serializable data class AskWhy(val kind: String = "", val text: String = "", val truth: String = "inferred", val evidence: List<EdgeEvidence> = emptyList())
@Serializable data class AskMatch(val mediaItemId: String, val score: Double = 0.0, val why: List<AskWhy> = emptyList())
@Serializable data class AskChip(val kind: String = "", val label: String = "")
@Serializable data class AskRelaxation(val drop: String = "", val total: Int = 0)
@Serializable data class AskBody(val query: String, val conversationId: String? = null)
@Serializable data class AskAnswerDto(
    val conversationId: String, val turn: Int = 0, val mode: String = "basic", val summary: String = "",
    val understood: List<AskChip> = emptyList(), val unsupported: List<String> = emptyList(), val matches: List<AskMatch> = emptyList(),
    val total: Int = 0, val relaxations: List<AskRelaxation> = emptyList(), val notices: List<String> = emptyList(), val items: List<ItemCard> = emptyList(),
)
@Serializable data class EndedDto(val ended: Boolean = false)
