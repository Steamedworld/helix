package app.helix.data

import app.helix.network.ApiException
import app.helix.model.HelixJson
import app.helix.network.HelixHttp
import kotlinx.serialization.builtins.ListSerializer
import okhttp3.HttpUrl
import java.net.URLEncoder

/** Typed access to the Home's existing APIs. Recommendations and permissions are decided by the Home, never here. */
class HelixApi(private val http: HelixHttp) {
    private fun id(s: String) = URLEncoder.encode(s, "UTF-8")
    private companion object { val LANG = Regex("^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8}){0,3}$") }

    suspend fun home(): HomeFeed = http.get("api/v1/home", HomeFeed.serializer())
    suspend fun libraries(): List<LibraryInfo> = http.get("api/v1/libraries", ListSerializer(LibraryInfo.serializer()))

    suspend fun search(q: String? = null, kinds: List<String> = emptyList(), genre: String? = null, libraryId: String? = null, unwatched: Boolean = false, sort: String? = null, limit: Int = 40, offset: Int = 0): SearchResult {
        val query = buildMap {
            if (!q.isNullOrBlank()) put("q", q)
            if (kinds.isNotEmpty()) put("kind", kinds.joinToString(","))
            if (genre != null) put("genre", genre)
            if (libraryId != null) put("library_id", libraryId)
            if (unwatched) put("unwatched", "true")
            if (sort != null) put("sort", sort)
            put("limit", limit.toString()); put("offset", offset.toString())
        }
        return http.get("api/v1/search", SearchResult.serializer(), query)
    }

    // ── Wave IX: read-only Home health for administrators (docs/wave-ix/NATIVE_API.md). Two GET calls and nothing else: writes are web-only. ──
    suspend fun adminHealthSummary(): AdminHealthSummary = http.get("api/v1/admin/health/summary", AdminHealthSummary.serializer())
    suspend fun adminFindings(limit: Int = 50): AdminFindingList = http.get("api/v1/admin/health/findings", AdminFindingList.serializer(), mapOf("status" to "unresolved", "limit" to limit.toString()))

    // ── Wave XI-C..F: member cultural experiences (docs/wave-xi/NATIVE_API.md). Every route answers 404 while the Bridge is off. ──
    suspend fun culturalStatus(): CulturalStatusDto = http.get("api/v1/cultural/status", CulturalStatusDto.serializer())
    suspend fun pathways(): PathwayListDto = http.get("api/v1/cultural/pathways", PathwayListDto.serializer())
    suspend fun pathway(pathwayId: String): PathwayDto = http.get("api/v1/cultural/pathways/${id(pathwayId)}", PathwayDto.serializer())
    /** [lang] only orders the published alternate titles; it goes to the member's own Home and nowhere else. */
    suspend fun titleContext(itemId: String, lang: String? = null): TitleContextDto =
        http.get("api/v1/cultural/items/${id(itemId)}/context", TitleContextDto.serializer(), lang?.takeIf { LANG.matches(it) }?.let { mapOf("lang" to it) } ?: emptyMap())
    suspend fun culturalEntity(entityId: String): CulturalEntityDto = http.get("api/v1/cultural/entities/${id(entityId)}", CulturalEntityDto.serializer())
    suspend fun culturalPreferences(): CulturalPreferencesDto = http.get("api/v1/cultural/preferences", CulturalPreferencesDto.serializer())
    suspend fun setCulturalPreferences(useInSuggestions: Boolean): CulturalPreferencesDto =
        http.put("api/v1/cultural/preferences", HelixJson.encodeToString(CulturalPreferencesDto.serializer(), CulturalPreferencesDto(useInSuggestions)), CulturalPreferencesDto.serializer())

    // ── Wave VIII-Q: Helix Intelligence (docs/wave-viii/NATIVE_API.md). The Home answers 404 on every route below while the engine is off. ──
    suspend fun discoveryCaps(): DiscoveryCaps = http.get("api/v1/discover/capabilities", DiscoveryCaps.serializer())
    /** Search with a discovery [mode] (`strong` or `hybrid`) and match explanations. Only the Home ranks. */
    suspend fun searchExplained(q: String, mode: String, kinds: List<String> = emptyList(), limit: Int = 40, interpret: Boolean = false, drop: List<String> = emptyList(),
                                yearFrom: Int? = null, yearTo: Int? = null, minMinutes: Int? = null, maxMinutes: Int? = null): ExplainedSearch {
        val query = buildMap {
            put("q", q); put("mode", mode); put("explain", "1")
            if (kinds.isNotEmpty()) put("kind", kinds.joinToString(","))
            put("limit", limit.toString())
            // Interpreted search is opt-in: only screens that show what was understood send it.
            if (interpret) {
                put("interpret", "1")
                if (drop.isNotEmpty()) put("drop", drop.joinToString("|"))
                yearFrom?.let { put("nl_year_from", it.toString()) }; yearTo?.let { put("nl_year_to", it.toString()) }
                minMinutes?.let { put("nl_min_minutes", it.toString()) }; maxMinutes?.let { put("nl_max_minutes", it.toString()) }
            }
        }
        return http.get("api/v1/search", ExplainedSearch.serializer(), query)
    }
    suspend fun similar(itemId: String, limit: Int = 12): SimilarResult = http.get("api/v1/discover/similar/${id(itemId)}", SimilarResult.serializer(), mapOf("limit" to limit.toString()))
    suspend fun themes(): ThemesDto = http.get("api/v1/discover/themes", ThemesDto.serializer())
    suspend fun constellation(focus: String, relations: List<String> = emptyList()): ConstellationDto =
        http.get("api/v1/discover/constellation", ConstellationDto.serializer(), buildMap { put("focus", focus); if (relations.isNotEmpty()) put("relations", relations.joinToString(",")) })
    suspend fun curator(): CuratorDto = http.get("api/v1/discover/curator", CuratorDto.serializer())
    suspend fun setCuratorConsent(enabled: Boolean): ConsentDto =
        http.put("api/v1/discover/curator/consent", HelixJson.encodeToString(ConsentBody.serializer(), ConsentBody(enabled)), ConsentDto.serializer())
    suspend fun curatorProfile(): ProfileDto = http.get("api/v1/discover/curator/profile", ProfileDto.serializer())
    suspend fun resetCuratorProfile(): ResetDto = http.delete("api/v1/discover/curator/profile", ResetDto.serializer())
    suspend fun programme(themeId: String?, minutes: Int?, count: Int? = null): ProgrammeDto =
        http.post("api/v1/discover/curator/programme", HelixJson.encodeToString(ProgrammeBody.serializer(), ProgrammeBody(themeId, minutes, count)), ProgrammeDto.serializer())
    /** Saving a programme uses the existing collection endpoints: a private, hand-picked collection. */
    suspend fun saveProgramme(name: String, itemIds: List<String>): Boolean {
        val c = http.post("api/v1/collections", HelixJson.encodeToString(NewCollectionBody.serializer(), NewCollectionBody(name)), CreatedId.serializer())
        itemIds.forEach { http.post("api/v1/collections/${id(c.id)}/items", HelixJson.encodeToString(AddItemBody.serializer(), AddItemBody(it)), Empty.serializer()) }
        return true
    }
    suspend fun ask(query: String, conversationId: String?): AskAnswerDto =
        http.post("api/v1/discover/ask", HelixJson.encodeToString(AskBody.serializer(), AskBody(query, conversationId)), AskAnswerDto.serializer())
    suspend fun endAsk(conversationId: String): EndedDto = http.delete("api/v1/discover/ask/${id(conversationId)}", EndedDto.serializer())

    suspend fun shows(libraryId: String? = null): List<ShowSummary> =
        http.get("api/v1/shows", ListSerializer(ShowSummary.serializer()), libraryId?.let { mapOf("library_id" to it) } ?: emptyMap())
    suspend fun show(showId: String): ShowDetail = http.get("api/v1/shows/${id(showId)}", ShowDetail.serializer())
    suspend fun episodes(seasonId: String): List<EpisodeInfo> = http.get("api/v1/seasons/${id(seasonId)}/episodes", ListSerializer(EpisodeInfo.serializer()))
    suspend fun item(itemId: String): MediaDetail = http.get("api/v1/media/${id(itemId)}", MediaDetail.serializer())
    /** Wave VII (Cinema OS): episode → show, credits, genres and collections, as the web client reads them. */
    suspend fun episode(episodeId: String): EpisodeRef = http.get("api/v1/episodes/${id(episodeId)}", EpisodeRef.serializer())
    suspend fun credits(itemId: String): Credits = http.get("api/v1/media/${id(itemId)}/credits", Credits.serializer())
    suspend fun genres(): List<GenreCount> = http.get("api/v1/genres", ListSerializer(GenreCount.serializer()))
    suspend fun collections(): List<CollectionSummary> = http.get("api/v1/collections", ListSerializer(CollectionSummary.serializer()))
    suspend fun collection(collectionId: String): CollectionDetail = http.get("api/v1/collections/${id(collectionId)}", CollectionDetail.serializer())
    suspend fun sources(itemId: String): SourcesResult = http.get("api/v1/media/${id(itemId)}/sources", SourcesResult.serializer())
    /** The episode after this one. The Home answers `{"episode": {...}}`, or 404 when there is none. */
    suspend fun nextEpisode(episodeId: String): EpisodeInfo? = runCatching { http.get("api/v1/episodes/${id(episodeId)}/next", NextEpisode.serializer()).episode }.getOrNull()

    suspend fun watchlist(): WatchlistPage = http.get("api/v1/me/watchlist", WatchlistPage.serializer())
    suspend fun onWatchlist(itemId: String): Boolean = http.get("api/v1/me/watchlist/${id(itemId)}", WatchlistState.serializer()).onWatchlist
    suspend fun setWatchlist(itemId: String, on: Boolean) {
        if (on) http.put("api/v1/me/watchlist/${id(itemId)}", "{}", Empty.serializer()) else http.delete("api/v1/me/watchlist/${id(itemId)}", Empty.serializer())
    }
    suspend fun history(): WatchlistPage = http.get("api/v1/me/history", WatchlistPage.serializer())
    suspend fun removeFromHistory(itemId: String) { http.delete("api/v1/me/history/${id(itemId)}", Empty.serializer()) }

    suspend fun watchState(itemId: String): WatchState? = http.get("api/v1/watchstate/${id(itemId)}", WatchStateOrNull.serializer()).value()
    suspend fun saveProgress(itemId: String, positionSeconds: Double, durationSeconds: Double?, completed: Boolean = false): WatchState =
        http.put("api/v1/watchstate/${id(itemId)}", HelixJson.encodeToString(WatchProgressBody.serializer(), WatchProgressBody(positionSeconds, durationSeconds, completed)), WatchState.serializer())

    /**
     * Continuity-aware save: sends the revision this device last saw. If another device has since moved the
     * progress, the Home refuses (409) and the current state is returned instead of being overwritten.
     * [force] is only for deliberate user actions (restart, mark unwatched).
     */
    suspend fun saveProgressChecked(itemId: String, positionSeconds: Double, durationSeconds: Double?, completed: Boolean, baseRevision: Int, force: Boolean = false): SaveResult =
        try {
            SaveResult.Saved(http.put("api/v1/watchstate/${id(itemId)}", HelixJson.encodeToString(WatchProgressBody.serializer(), WatchProgressBody(positionSeconds, durationSeconds, completed, baseRevision, force)), WatchState.serializer()))
        } catch (e: ApiException.Conflict) {
            if (e.code != "progress_conflict") throw e
            SaveResult.Conflict(HelixJson.decodeFromString(ProgressConflictBody.serializer(), e.body).current)
        }

    suspend fun preferences(): ViewerPreferences = http.get("api/v1/me/preferences", ViewerPreferences.serializer())

    suspend fun decide(itemId: String, req: DecisionRequest): PlaybackDecision =
        http.post("api/v1/media/${id(itemId)}/playback-decision", HelixJson.encodeToString(DecisionRequest.serializer(), req), PlaybackDecision.serializer())
    suspend fun planFailover(itemId: String, body: FailoverBody): FailoverPlan =
        http.post("api/v1/media/${id(itemId)}/failover", HelixJson.encodeToString(FailoverBody.serializer(), body), FailoverPlan.serializer())

    /** Signed media/artwork URLs are resolved against the Home address (see [HomeUrls]). */
    fun media(url: String?): String? = HomeUrls.resolve(http.baseUrl, url)
}

/** `data: null` (never started) decodes to an empty wrapper. */
@kotlinx.serialization.Serializable(with = WatchStateOrNullSerializer::class)
class WatchStateOrNull(private val state: WatchState?) { fun value() = state }

object WatchStateOrNullSerializer : kotlinx.serialization.KSerializer<WatchStateOrNull> {
    override val descriptor = WatchState.serializer().descriptor
    override fun deserialize(decoder: kotlinx.serialization.encoding.Decoder): WatchStateOrNull {
        val json = (decoder as kotlinx.serialization.json.JsonDecoder).decodeJsonElement()
        return if (json is kotlinx.serialization.json.JsonNull) WatchStateOrNull(null)
        else WatchStateOrNull(HelixJson.decodeFromJsonElement(WatchState.serializer(), json))
    }
    override fun serialize(encoder: kotlinx.serialization.encoding.Encoder, value: WatchStateOrNull) = throw UnsupportedOperationException()
}

object HomeUrls {
    /**
     * The Home may advertise itself under another host (reverse proxy, BASE_URL). A client never connects to a
     * host the server names: anything absolute is reduced to path+query and re-based on the address the user
     * entered. Relative values are resolved against it. Non-http(s) schemes are refused.
     */
    fun resolve(base: HttpUrl, url: String?): String? {
        if (url.isNullOrBlank()) return null
        val abs = url.toHttpUrlOrNullSafe()
        if (abs != null) {
            if (abs.scheme != "http" && abs.scheme != "https") return null
            return base.newBuilder().encodedPath(abs.encodedPath).encodedQuery(abs.encodedQuery).build().toString()
        }
        if (url.contains("://") || url.startsWith("//")) return null
        return base.resolve(url)?.takeIf { it.host == base.host && it.port == base.port }?.toString()
    }
    private fun String.toHttpUrlOrNullSafe() = if (startsWith("http://") || startsWith("https://")) okhttp3.HttpUrl.Companion.run { toHttpUrlOrNull() } else null
}
