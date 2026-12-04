package app.helix.data

import kotlinx.serialization.Serializable

@Serializable data class Progress(val positionSeconds: Double = 0.0, val durationSeconds: Double? = null, val completed: Boolean = false, val updatedAt: String? = null)

/** A poster-sized summary of a movie, show or episode. Fields mirror the Home's item card. */
@Serializable data class ItemCard(
    val id: String, val kind: String, val title: String, val year: Int? = null, val overview: String? = null,
    val libraryId: String? = null, val parentId: String? = null, val seasonNumber: Int? = null, val episodeNumber: Int? = null,
    val episodeTitle: String? = null, val runtimeSeconds: Int? = null, val contentRating: String? = null,
    val posterUrl: String? = null, val backdropUrl: String? = null, val genres: List<String> = emptyList(),
    val addedAt: String? = null, val available: Boolean = true, val remote: Boolean = false,
    val progress: Progress? = null, val alsoOn: List<String> = emptyList(),
) {
    val isPlayable get() = kind == "movie" || kind == "episode"
}

@Serializable data class HomeRow(val id: String, val kind: String, val title: String, val items: List<ItemCard> = emptyList(), val reasons: Map<String, String> = emptyMap())
@Serializable data class HomeFeed(val rows: List<HomeRow> = emptyList())
@Serializable data class SearchResult(val items: List<ItemCard> = emptyList(), val total: Int = 0)
@Serializable data class WatchlistPage(val items: List<ItemCard> = emptyList(), val total: Int = 0)
@Serializable data class WatchlistState(val onWatchlist: Boolean = false)

/** Only the fields a client needs; the Home's `root_path` is deliberately not modelled. */
@Serializable data class LibraryInfo(val id: String, val name: String, val kind: String)

@Serializable data class ShowSummary(val id: String, val title: String, val year: Int? = null, val posterUrl: String? = null, val backdropUrl: String? = null, val episodeCount: Int = 0, val overview: String? = null)
@Serializable data class SeasonInfo(val id: String, val seasonNumber: Int, val episodeCount: Int = 0, val posterUrl: String? = null, val overview: String? = null)
@Serializable data class ShowDetail(val id: String, val title: String, val year: Int? = null, val posterUrl: String? = null, val backdropUrl: String? = null, val overview: String? = null, val contentRating: String? = null, val seasons: List<SeasonInfo> = emptyList())
@Serializable data class EpisodeWatch(val position_seconds: Double = 0.0, val duration_seconds: Double? = null, val completed: Boolean = false)
@Serializable data class NextEpisode(val episode: EpisodeInfo? = null)
@Serializable data class EpisodeInfo(val id: String, val episodeNumber: Int? = null, val seasonNumber: Int? = null, val title: String = "", val episodeTitle: String? = null, val overview: String? = null, val runtime: Int? = null, val posterUrl: String? = null, val hasPlayableFile: Boolean = false, val watchState: EpisodeWatch? = null)

@Serializable data class MediaDetail(
    val id: String, val kind: String, val title: String, val year: Int? = null, val overview: String? = null,
    val content_rating: String? = null, val runtime_seconds: Int? = null, val posterUrl: String? = null, val backdropUrl: String? = null,
    /** Wave VII: the stored versions (quality, resolution, audio), as the Home lists them. */
    val versions: List<MediaVersionInfo> = emptyList(),
)
@Serializable data class MediaVersionInfo(val id: String = "", val label: String? = null, val quality_label: String? = null, val resolution_height: Int? = null, val audio_codec: String? = null)

/** Wave VII: an episode with the show and season it belongs to (`/api/v1/episodes/:id`). */
@Serializable data class EpisodeRef(val id: String, val showId: String, val seasonId: String = "", val showTitle: String = "", val seasonNumber: Int? = null, val episodeNumber: Int? = null)
@Serializable data class CreditPerson(val name: String, val role: String, val character: String? = null)
@Serializable data class Credits(val genres: List<String> = emptyList(), val people: List<CreditPerson> = emptyList())
@Serializable data class GenreCount(val genre: String, val count: Int = 0)
@Serializable data class CollectionSummary(val id: String, val name: String, val description: String? = null, val kind: String = "manual", val visibility: String = "private", val itemCount: Int? = null)
@Serializable data class CollectionDetail(val id: String, val name: String, val items: List<ItemCard> = emptyList())

@Serializable data class WatchState(val position_seconds: Double = 0.0, val duration_seconds: Double? = null, val completed: Boolean = false, val updated_at: String? = null, val revision: Int = 0)
@Serializable data class WatchProgressBody(val position_seconds: Double, val duration_seconds: Double? = null, val completed: Boolean = false, val base_revision: Int? = null, val force: Boolean = false)
@Serializable data class ProgressConflictBody(val current: WatchState)

/** Result of a continuity-aware progress write. */
sealed interface SaveResult {
    data class Saved(val state: WatchState) : SaveResult
    /** Another device moved this title's progress on; nothing was overwritten. */
    data class Conflict(val current: WatchState) : SaveResult
}

@Serializable data class SourceCopy(val mediaItemId: String, val home: String = "", val local: Boolean = true, val state: String = "ready", val quality: String? = null, val resolutionHeight: Int? = null)
@Serializable data class Resume(val mediaItemId: String, val positionSeconds: Double = 0.0, val durationSeconds: Double? = null, val updatedAt: String? = null)
@Serializable data class SourcesResult(val mediaItemId: String, val copies: List<SourceCopy> = emptyList(), val reason: String = "", val resume: Resume? = null)

@Serializable data class ViewerPreferences(
    val audioLanguage: String? = null, val subtitleLanguage: String? = null, val subtitleMode: String = "auto", val playbackQuality: String = "original",
)

// ── Playback decision ───────────────────────────────────────────────────────
@Serializable data class ClientProfile(
    val containers: List<String>, val videoCodecs: List<String>, val audioCodecs: List<String>,
    val maxHeight: Int? = null, val hdr: Boolean = false,
)
@Serializable data class DecisionRequest(
    val client: ClientProfile, val audioTrack: Int? = null, val subtitleTrack: String? = null, val quality: String? = null, val startSeconds: Double? = null,
)
@Serializable data class TrackOption(
    val id: String, val typeIndex: Int = 0, val label: String = "", val language: String? = null, val codec: String? = null,
    val isDefault: Boolean = false, val isForced: Boolean = false, val deliverable: Boolean = true, val burnIn: Boolean = false, val url: String? = null,
)
@Serializable data class SubtitleSel(val id: String, val label: String = "", val forced: Boolean = false, val url: String = "")
@Serializable data class BurnedSubtitle(val id: String, val label: String = "")
@Serializable data class PlaybackDecision(
    val local: Boolean = true, val fileId: String? = null, val strategy: String = "unsupported", val explanation: String = "",
    val streamUrl: String? = null, val seekMode: String = "native", val startSeconds: Double = 0.0, val durationSeconds: Double? = null,
    val audioTrack: Int? = null, val audioTracks: List<TrackOption> = emptyList(), val subtitleTracks: List<TrackOption> = emptyList(),
    val subtitle: SubtitleSel? = null, val burnedSubtitle: BurnedSubtitle? = null, val hdr: String? = null, val tonemap: Boolean = false,
    val expiresAt: String? = null, val refreshAfter: String? = null,
)

@Serializable data class FailoverBody(val positionSeconds: Double, val failedItemIds: List<String> = emptyList(), val intent: String = "interrupted")
@Serializable data class FailoverAlternative(val mediaItemId: String, val home: String = "", val local: Boolean = true, val health: String = "", val equivalence: String = "", val resolutionHeight: Int? = null, val resumeAt: Double = 0.0, val resumeVerified: Boolean = false)
@Serializable data class FailoverPlan(val action: String = "none", val reason: String = "", val alternatives: List<FailoverAlternative> = emptyList(), val autoSwitchesRemaining: Int = 0)

@Serializable data class Empty(val ok: Boolean? = null, val removed: Boolean? = null, val onWatchlist: Boolean? = null)
