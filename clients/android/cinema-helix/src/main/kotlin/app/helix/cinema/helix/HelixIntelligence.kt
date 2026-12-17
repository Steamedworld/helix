package app.helix.cinema.helix

import app.helix.cinema.*
import app.helix.data.*
import app.helix.network.ApiException
import kotlinx.coroutines.CancellationException

/**
 * Production [IntelligenceSource] over the Home's discovery routes (`/api/v1/discover/...`). Thin by design: it maps the Home's
 * answers onto the presentation contract and resolves cards into Cinema titles through [resolve]. It ranks nothing,
 * filters nothing, stores nothing, and has no database of its own. Every Home refusal is passed on as an honest state.
 *
 * [resolve] turns the cards a response carried into Cinema title ids (an episode resolves to its show) and registers
 * those titles with the host source so Detail, Library and offline screens can open them.
 */
class HelixIntelligence(
    private val api: HelixApi,
    private val resolve: suspend (List<ItemCard>) -> Map<String, String>,
) : IntelligenceSource {

    private suspend fun <T> call(conversationHeld: Boolean = false, block: suspend () -> Intel<T>): Intel<T> =
        try { block() }
        catch (e: CancellationException) { throw e }
        catch (e: ApiException) { fail(e, conversationHeld) }
        catch (_: Exception) { Intel.Failed("The Home did not answer. Nothing was guessed in its place.") }

    internal fun <T> fail(e: ApiException, conversationHeld: Boolean = false): Intel<T> = when (e) {
        is ApiException.NotFound -> {
            val m = e.message.orEmpty()
            when {
                conversationHeld && m.contains("ended", true) -> Intel.Failed("That conversation ended. Ask your question again to start a new one.", ended = true)
                // The Home words a missing or hidden title as "Not found" (constellations) or "Media item not found" (similar titles).
                // Only a feature-off answer ("… is not enabled") may be shown as "off"; a missing title must never read as that.
                m.contains("not found", true) -> Intel.Failed("That isn’t here. It may have been removed, or it isn’t in a library you can see.", missing = true)
                else -> Intel.Off()
            }
        }
        is ApiException.RateLimited -> Intel.Failed("That was a lot of questions at once. Try again in a minute.", limited = true)
        is ApiException.Server -> Intel.Failed(if (e.status == 503) "Helix is busy right now. Try again shortly." else "The Home could not answer that. Nothing was guessed in its place.")
        // 409 means "this conversation is full" only for a question asked inside a conversation; elsewhere it is an ordinary refusal.
        is ApiException.Conflict -> if (conversationHeld) Intel.Failed("A conversation holds a limited number of questions. Start a new one.", ended = true)
            else Intel.Failed("The Home could not save that right now. Nothing was changed.")
        is ApiException.SessionEnded, is ApiException.Unauthorized -> Intel.Failed("Your session has ended. Please sign in again.")
        is ApiException.Offline, is ApiException.Timeout -> Intel.Failed(e.message ?: "Can’t reach your Home.")
        else -> Intel.Failed("The Home could not answer that. Nothing was guessed in its place.")
    }

    override suspend fun capabilities(): Intel<IntelCaps> = try {
        val c = api.discoveryCaps()
        Intel.Ok(IntelCaps(c.mode, c.semantic, c.similar, c.constellations, c.curator, c.ask))
    } catch (e: CancellationException) { throw e }
    // An older Home has no such route: that is "off", not an error.
    catch (e: ApiException.NotFound) { Intel.Ok(IntelCaps.OFF) }
    catch (e: ApiException) { fail(e) }
    catch (_: Exception) { Intel.Failed("The Home did not answer.") }

    private fun why(w: ItemWhy?): MatchWhy? = w?.let {
        MatchWhy("text" in it.by, "meaning" in it.by, it.terms, it.fields, it.similarity, it.shared?.genres.orEmpty(), it.shared?.people.orEmpty())
    }

    private suspend fun hits(items: List<ItemCardWithWhy>): List<DiscoveryHit> {
        val ids = resolve(items.map { it.card() })
        val seen = HashSet<String>()
        return items.mapNotNull { c -> ids[c.id]?.takeIf { seen.add(it) }?.let { DiscoveryHit(it, why(c.why)) } }
    }

    override suspend fun discover(query: String, mode: DiscoveryMode) = call {
        val r = api.searchExplained(query.trim(), mode.wire, listOf("movie", "show"))
        Intel.Ok(DiscoveryResult(hits(r.items), r.total, r.degraded))
    }

    override suspend fun interpretedSearch(query: String, mode: DiscoveryMode, edits: SearchEdits) = call {
        val r = api.searchExplained(query.trim(), mode.wire, listOf("movie", "show"), interpret = true, drop = edits.drop,
            yearFrom = edits.yearFrom, yearTo = edits.yearTo, minMinutes = edits.minMinutes, maxMinutes = edits.maxMinutes)
        val ids = resolve(r.items.map { it.card() })
        val seen = HashSet<String>()
        val hits = r.items.mapNotNull { c -> ids[c.id]?.takeIf { seen.add(it) }?.let { DiscoveryHit(it, why(c.why), c.reasons.map { w -> AskReason(w.text, w.truth != "fact", w.evidence.map { e -> Evidence(e.field, e.snippet) }) }) } }
        val i = r.interpretation
        val u = r.intent?.let { SearchUnderstanding(it, i?.understood.orEmpty().map { c -> UnderstoodChip(c.id, c.kind, c.label) }, i?.removed.orEmpty(), i?.unsupported.orEmpty(), i?.notices.orEmpty(), i?.relaxations.orEmpty().map { x -> x.drop to x.total }, r.interpretDegraded != null) }
        Intel.Ok(DiscoveryResult(hits, r.total, r.degraded, understanding = u))
    }

    override suspend fun similar(titleId: String) = call {
        val r = api.similar(titleId)
        Intel.Ok(DiscoveryResult(hits(r.items), r.items.size, null, r.method))
    }

    override suspend fun themes() = call { Intel.Ok(api.themes().themes.map { ThemeInfo(it.id, it.label, it.definition, it.count) }) }

    override suspend fun constellation(focus: String) = call {
        val d = api.constellation(focus)
        val ids = resolve(d.items)
        // Title nodes use the media item id as their node id; the card id resolves to the Cinema title (an episode to its show).
        fun node(n: GraphNode): ConstNode = ConstNode(n.id, n.type, n.label, n.year, n.count, n.definition, if (n.type == "title") ids[n.id] else null)
        // An unknown value (a newer Home, e.g. a cultural relationship) is Unknown, never silently relabelled as inferred or fact.
        fun prov(p: String) = when (p) { "verified" -> Provenance.Fact; "inferred" -> Provenance.Inferred; "similarity" -> Provenance.Similarity; "admin" -> Provenance.Admin; else -> Provenance.Unknown }
        Intel.Ok(ConstellationView(
            node(d.focus), d.nodes.map(::node),
            d.edges.map { e -> ConstEdge(e.id, e.from, e.to, e.relation, prov(e.provenance), e.band, e.strength, e.explanation, e.evidence.map { Evidence(it.field, it.snippet) }) },
            d.notices, d.unavailable, d.truncated, d.coverage.titlesInScope, d.coverage.withThemes,
            published(d),
        ))
    }

    /** Wave XI-D: outside works, each named with the published relationship and the title on the map it connects to. */
    private fun published(d: ConstellationDto): List<PublishedWork> {
        if (d.culturalNodes.isEmpty()) return emptyList()
        val labels = (d.nodes + d.focus).associate { it.id to it.label }
        return d.culturalNodes.flatMap { n ->
            d.culturalEdges.filter { it.from == n.id || it.to == n.id }.mapNotNull { e ->
                val other = if (e.from == n.id) e.to else e.from
                labels[other]?.let { PublishedWork(n.label, n.year, n.family, CulturalAvailability.of(n.availability), e.relation, it) }
            }
        }
    }

    private fun pick(p: PickDto, ids: Map<String, String>): Pick? {
        val id = ids[p.mediaItemId] ?: return null
        val r = p.reason
        return Pick(id, IntelText.pickReason(r.kind, r.themeLabel, r.name, r.genre, r.becauseTitles.map { it.title }, r.addedDaysAgo, r.matched), p.truth != "fact", p.evidence.map { Evidence(it.field, it.snippet) }, p.published.map { it.text }.filter { it.isNotBlank() })
    }

    override suspend fun curator() = call {
        val d = api.curator()
        val ids = resolve(d.items)
        Intel.Ok(CuratorView(d.consent, d.basis, d.notices, d.picks.mapNotNull { pick(it, ids) }, d.overlooked.mapNotNull { pick(it, ids) }, d.publishedBy))
    }

    override suspend fun setCuratorConsent(enabled: Boolean) = call { Intel.Ok(api.setCuratorConsent(enabled).consent) }

    override suspend fun curatorProfile() = call {
        val p = api.curatorProfile().profile
        Intel.Ok(p?.let { ProfileView(it.themes.map { t -> Weighted(t.label, t.weight) }, it.genres.map { g -> Weighted(g.name, g.weight) }, it.creators.map { c -> Weighted(c.name, c.weight) }, it.basedOnTitles) })
    }

    override suspend fun resetCuratorProfile() = call { api.resetCuratorProfile(); Intel.Ok(Unit) }

    override suspend fun programme(themeId: String?, minutes: Int?) = call {
        val d = api.programme(themeId, minutes)
        val ids = resolve(d.cards)
        Intel.Ok(ProgrammeView(d.themeId, d.themeLabel, d.basis, d.totalMinutes, d.items.mapNotNull { i -> ids[i.mediaItemId]?.let { ProgrammeEntry(it, i.minutes) } }, d.notices))
    }

    override suspend fun saveProgramme(name: String, titleIds: List<String>) = call { api.saveProgramme(name, titleIds); Intel.Ok(Unit) }

    override suspend fun ask(query: String, conversationId: String?) = call(conversationHeld = conversationId != null) {
        val a = api.ask(query.trim().take(300), conversationId)
        val ids = resolve(a.items)
        Intel.Ok(AskView(
            a.conversationId, a.turn, a.summary, a.understood.map { it.label }, a.unsupported,
            a.matches.mapNotNull { m -> ids[m.mediaItemId]?.let { AskResult(it, m.why.map { w -> AskReason(w.text, w.truth != "fact", w.evidence.map { e -> Evidence(e.field, e.snippet) }) }) } },
            a.total, a.relaxations.map { it.drop to it.total }, a.notices,
        ))
    }

    /** Best effort: a failure is ignored, but cancellation is not (swallowing it would let cancelled work carry on). */
    override suspend fun endAsk(conversationId: String) {
        try { api.endAsk(conversationId) }
        catch (e: CancellationException) { throw e }
        catch (_: Exception) { }
    }
}
