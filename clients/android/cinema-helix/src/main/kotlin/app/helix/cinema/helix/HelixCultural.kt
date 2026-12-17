package app.helix.cinema.helix

import app.helix.cinema.*
import app.helix.data.*
import app.helix.network.ApiException
import kotlinx.coroutines.CancellationException

/**
 * Production [CulturalSource] over `/api/v1/cultural/...` (Wave XI-C..F). Thin by design: it maps the Home's answers onto the
 * presentation contract and resolves the member's own cards into Cinema titles through [resolve]. It decides no availability,
 * stores nothing and never requests a URL. A 404 is "off": the Home answers an off Bridge, a withheld package, a hidden title
 * and an unknown id identically, so nothing here can tell them apart, and it does not try.
 */
class HelixCultural(
    private val api: HelixApi,
    private val resolve: suspend (List<ItemCard>) -> Map<String, String>,
) : CulturalSource {

    private suspend fun <T> call(block: suspend () -> Intel<T>): Intel<T> =
        try { block() }
        catch (e: CancellationException) { throw e }
        catch (e: ApiException) { fail(e) }
        catch (_: Exception) { Intel.Failed("The Home did not answer. Nothing was guessed in its place.") }

    internal fun <T> fail(e: ApiException): Intel<T> = when (e) {
        is ApiException.NotFound -> Intel.Off(OFF)
        is ApiException.RateLimited -> Intel.Failed("That was a lot of requests at once. Try again in a minute.", limited = true)
        is ApiException.SessionEnded, is ApiException.Unauthorized -> Intel.Failed("Your session has ended. Please sign in again.")
        is ApiException.Offline, is ApiException.Timeout -> Intel.Failed(e.message ?: "Can’t reach your Home.")
        else -> Intel.Failed("The Home could not answer that. Nothing was guessed in its place.")
    }

    private fun credit(a: CulturalAttributionDto, s: CulturalSourceDto, o: OutboundDto?) =
        CulturalCredit(a.producerName, a.statement, s.asOf, s.mayBeOutdated, s.note, o?.let { OutboundLink.of(it.url, it.label) })

    private fun claim(c: ClaimDto) = CulturalClaim(c.text, c.kind, c.interpretive, c.confidence,
        c.sources.map { ClaimSource(it.label, it.type, it.citation, OutboundLink.of(it.url, it.label.ifBlank { "Source" })) })

    /** Only ids the Home listed for this member, mapped through the cards it sent. An unresolvable id is dropped, never guessed. */
    private fun titles(items: List<String>, ids: Map<String, String>) = items.mapNotNull { ids[it] }.distinct()

    override suspend fun home() = call {
        val s = api.culturalStatus()
        val list = if (s.pathways > 0) api.pathways().pathways else emptyList()
        Intel.Ok(CulturalHome(credit(s.attribution, s.source, s.outbound), list.map { PathwayInfo(it.id, it.title, it.summary, it.difficulty, it.stops) }))
    }

    override suspend fun pathway(id: String) = call {
        val d = api.pathway(id)
        val ids = resolve(d.items)
        val stops = d.steps.sortedBy { it.position }.mapNotNull { s ->
            when (s.type) {
                "work" -> s.work?.let { w ->
                    val a = CulturalAvailability.of(s.availability?.state)
                    PathwayStop.Work(w.title, w.year, w.family, a, s.availability?.reason, if (a == CulturalAvailability.Available) titles(s.availability?.items.orEmpty(), ids) else emptyList(), s.narration)
                }
                "entity" -> s.entity?.let { PathwayStop.Entity(it.id, it.kind, it.name, s.narration) }
                "section" -> PathwayStop.Section(s.title.orEmpty(), s.narration)
                "pause", "note" -> s.narration?.let { PathwayStop.Note(it) }
                else -> null
            }
        }
        Intel.Ok(PathwayView(d.pathway.id, d.pathway.title, d.pathway.summary, d.pathway.difficulty, stops, d.summary.stops, d.summary.inYourLibraries,
            d.summary.withdrawnStops, d.next?.let { ids[it.mediaItemId] }, titles(d.programmeItems, ids), credit(d.attribution, d.source, d.outbound)))
    }

    override suspend fun context(titleId: String, lang: String?) = call {
        val d = api.titleContext(titleId, lang)
        val w = d.work
        Intel.Ok(TitleContext(
            w.title, w.year, w.originalTitle, w.primaryLanguage, w.countryOrRegion, w.summary,
            d.titles.map { it.text }.filter { it != w.title }.distinct(),
            d.entities.map { EntityRef(it.id, it.kind, it.name, it.predicate) }, d.claims.map(::claim),
            d.appearsIn.map { PathwayInfo(it.id, it.title, null, null, 0) },
            d.relatedElsewhere.map { RelatedWork(it.title, it.year, it.family, it.predicate, it.creators) },
            d.canReviewLink, credit(d.attribution, d.source, d.outbound),
        ))
    }

    override suspend fun entity(id: String) = call {
        val d = api.culturalEntity(id)
        val ids = resolve(d.items)
        Intel.Ok(CulturalEntityView(d.entity.id, d.entity.kind, d.entity.name, d.entity.summary, d.claims.map(::claim),
            d.works.map { w ->
                val a = CulturalAvailability.of(w.availability.state)
                EntityWork(w.title, w.year, w.family, w.predicate, a, if (a == CulturalAvailability.Available) titles(w.availability.items, ids) else emptyList())
            }, credit(d.attribution, d.source, d.outbound)))
    }

    override suspend fun useInSuggestions() = call { Intel.Ok(api.culturalPreferences().useInSuggestions) }
    override suspend fun setUseInSuggestions(on: Boolean) = call { Intel.Ok(api.setCulturalPreferences(on).useInSuggestions) }

    companion object { const val OFF = "Cultural context is not turned on for this Home." }
}
