package app.helix.data

import kotlinx.serialization.Serializable

/**
 * Wave XI-C..F: wire types for member cultural experiences (docs/wave-xi/NATIVE_API.md, "Member experiences"). They mirror
 * the web client's `packages/frontend/src/api/culturalMember.ts`. Every field the Home may omit has a default so an older or
 * newer Home never breaks decoding. Text is what the publisher's verified package says; availability is decided by the Home
 * inside the member's own Scope. Nothing here fetches a URL: `url` fields are descriptive data for the member's own browser.
 */
@Serializable data class CulturalSourceDto(val generation: Int = 0, val asOf: String? = null, val ageDays: Int? = null, val mayBeOutdated: Boolean = false, val note: String = "")
@Serializable data class CulturalAttributionDto(val required: Boolean = true, val producerName: String = "", val statement: String = "", val url: String? = null)
@Serializable data class OutboundDto(val url: String, val label: String = "")
@Serializable data class WorkBriefDto(
    val id: String, val title: String = "", val year: Int? = null, val family: String = "", val format: String = "", val redirectedFrom: String? = null,
    val originalTitle: String? = null, val primaryLanguage: String? = null, val countryOrRegion: String? = null, val summary: String? = null,
)
@Serializable data class EntityBriefDto(val id: String, val kind: String = "", val name: String = "", val startYear: Int? = null, val endYear: Int? = null, val predicate: String? = null, val summary: String? = null)
@Serializable data class AvailabilityDto(val state: String = "not_in_libraries", val items: List<String> = emptyList(), val reason: String? = null)

@Serializable data class CulturalStatusDto(
    val available: Boolean = false, val attribution: CulturalAttributionDto = CulturalAttributionDto(), val source: CulturalSourceDto = CulturalSourceDto(),
    val outbound: OutboundDto? = null, val pathways: Int = 0,
)
@Serializable data class PathwaySummaryDto(val id: String, val title: String = "", val summary: String? = null, val difficulty: String? = null, val stops: Int = 0)
@Serializable data class PathwayListDto(
    val pathways: List<PathwaySummaryDto> = emptyList(), val attribution: CulturalAttributionDto = CulturalAttributionDto(),
    val source: CulturalSourceDto = CulturalSourceDto(), val outbound: OutboundDto? = null,
)
/** One step; `type` is `work`, `entity`, `section`, `pause` or `note`. An unknown type from a newer Home is skipped by the adapter. */
@Serializable data class PathwayStepDto(
    val id: String, val position: Int = 0, val type: String = "", val work: WorkBriefDto? = null, val availability: AvailabilityDto? = null,
    val entity: EntityBriefDto? = null, val title: String? = null, val narration: String? = null,
)
@Serializable data class PathwayHeadDto(val id: String, val title: String = "", val summary: String? = null, val difficulty: String? = null)
@Serializable data class PathwayCountsDto(val stops: Int = 0, val inYourLibraries: Int = 0, val withdrawnStops: Int = 0)
@Serializable data class NextStopDto(val stepId: String, val mediaItemId: String)
@Serializable data class PathwayDto(
    val pathway: PathwayHeadDto, val steps: List<PathwayStepDto> = emptyList(), val summary: PathwayCountsDto = PathwayCountsDto(),
    val next: NextStopDto? = null, val programmeItems: List<String> = emptyList(), val items: List<ItemCard> = emptyList(),
    val attribution: CulturalAttributionDto = CulturalAttributionDto(), val source: CulturalSourceDto = CulturalSourceDto(), val outbound: OutboundDto? = null,
)
@Serializable data class ClaimSourceDto(val label: String = "", val type: String = "", val link: String = "", val citation: String? = null, val url: String? = null)
@Serializable data class ClaimDto(val id: String, val kind: String = "", val interpretive: Boolean = false, val text: String = "", val confidence: String = "", val sources: List<ClaimSourceDto> = emptyList())
@Serializable data class AltTitleDto(val text: String, val aliasType: String = "", val language: String? = null)
@Serializable data class PathwayRefDto(val id: String, val title: String = "")
@Serializable data class RelatedWorkDto(
    val id: String, val title: String = "", val year: Int? = null, val family: String = "", val format: String = "",
    val predicate: String = "", val direction: String = "outgoing", val creators: List<String> = emptyList(),
)
@Serializable data class TitleContextDto(
    val work: WorkBriefDto, val titles: List<AltTitleDto> = emptyList(), val entities: List<EntityBriefDto> = emptyList(), val claims: List<ClaimDto> = emptyList(),
    val appearsIn: List<PathwayRefDto> = emptyList(), val relatedElsewhere: List<RelatedWorkDto> = emptyList(), val linkedBy: String = "administrator",
    val canReviewLink: Boolean = false, val attribution: CulturalAttributionDto = CulturalAttributionDto(), val source: CulturalSourceDto = CulturalSourceDto(),
    val outbound: OutboundDto? = null,
)
@Serializable data class EntityWorkDto(
    val id: String, val title: String = "", val year: Int? = null, val family: String = "", val format: String = "", val predicate: String = "",
    val availability: AvailabilityDto = AvailabilityDto(),
)
@Serializable data class CulturalEntityDto(
    val entity: EntityBriefDto, val claims: List<ClaimDto> = emptyList(), val works: List<EntityWorkDto> = emptyList(), val items: List<ItemCard> = emptyList(),
    val attribution: CulturalAttributionDto = CulturalAttributionDto(), val source: CulturalSourceDto = CulturalSourceDto(), val outbound: OutboundDto? = null,
)
@Serializable data class CulturalPreferencesDto(val useInSuggestions: Boolean = true)

/** `culturalNodes` on a constellation: public works outside the member's libraries. They carry no Helix card, poster or id. */
@Serializable data class CulturalNodeDto(val id: String, val label: String = "", val year: Int? = null, val family: String = "", val availability: String = "not_in_libraries")
/** A published reason on a Curator pick: an extra line, never a change to which titles were picked or their order. */
@Serializable data class PublishedReasonDto(val entityId: String = "", val kind: String = "", val name: String = "", val becauseYouWatched: Boolean = false, val text: String = "")
/** A published relationship on a constellation (Wave XI-B/D). Kept apart from `edges`; `provenance` is always `cultural`. */
@Serializable data class CulturalEdgeDto(val id: String, val from: String, val to: String, val relation: String = "", val provenance: String = "cultural")
