package app.helix.cinema.demo

import android.content.Context
import app.helix.cinema.*
import org.json.JSONArray
import org.json.JSONObject

/**
 * DEMONSTRATION ADAPTER. Deterministic, in-memory, fictional. Port of packages/frontend/src/cinema/demo/demoSource.ts;
 * reads the same fixtures.json and artIndex.json (copied into assets at build time). Debug builds only.
 */
class DemoSource(ctx: Context, private val multiSeason: Boolean = false) : CinemaSource {
    override val isDemo = true
    override val label = "Demonstration data · fictional library"

    private val F = JSONObject(ctx.assets.open("fixtures.json").bufferedReader().use { it.readText() })
    private val art = JSONObject(ctx.assets.open("artIndex.json").bufferedReader().use { it.readText() })

    private fun JSONArray.strings() = List(length()) { getString(it) }
    private fun JSONArray.objs() = List(length()) { getJSONObject(it) }
    private fun JSONArray.pairs() = List(length()) { val a = getJSONArray(it); a.getString(0) to a.getString(1) }
    private fun JSONObject.optStr(k: String): String? = if (has(k) && !isNull(k)) getString(k) else null

    private val base: List<CinemaTitle> = F.getJSONArray("T").objs().map { r ->
        val id = r.getString("id"); val a = art.getJSONObject(id)
        val seasons = if (r.has("seasons")) {
            val arr = r.getJSONArray("seasons")
            List(arr.length()) { si -> val names = arr.getJSONArray(si).strings(); names.mapIndexed { ei, n -> Episode(si + 1, ei + 1, n, r.getInt("run")) } }
        } else emptyList()
        val noPoster = r.optBoolean("noPoster", false)
        CinemaTitle(
            id, r.getString("t"), if (r.getString("kind") == "film") TitleKind.Film else TitleKind.Series, r.getString("g"), r.getInt("y"), r.getInt("run"),
            r.getString("d"), r.getString("c"), a.optDouble("hue", r.getDouble("hue")).toFloat(), r.getString("q"), r.getString("au"),
            r.getJSONArray("src").strings(), r.getJSONArray("cast").pairs().map { Cast(it.first, it.second) }, r.getString("syn"),
            if (r.has("eds")) r.getJSONArray("eds").pairs().map { Edition(it.first, it.second) } else emptyList(), seasons,
            Art("asset:" + a.getString("backdrop"), "asset:" + a.getString("thumb"), a.optStr("poster")?.takeIf { !noPoster }?.let { "asset:$it" },
                if (a.getString("status").startsWith("provisional")) Framing.Provisional else Framing.Clean),
        )
    }
    /**
     * Optional, isolated multi-season fixture ([multiSeason]) used to review season selection in the Inspector.
     * Off by default so every existing review state and count is unchanged. Fictional title; reuses an existing artwork entry.
     */
    private val all: List<CinemaTitle> = if (!multiSeason) base else {
        val a = art.getJSONObject("ledger")
        fun eps(season: Int, names: List<String>) = names.mapIndexed { i, n -> Episode(season, i + 1, n, 46) }
        base + CinemaTitle(
            "tidewater", "Tidewater", TitleKind.Series, "Television drama", 2024, 46, "Created by Anneke Voss", "Netherlands", a.optDouble("hue", 200.0).toFloat(), "1080p", "5.1",
            listOf("This Home"), listOf(Cast("Maren Okoye", "Harbour master"), Cast("Joris Klein", "Pilot")), "A tidal barrier fails, and two seasons follow the families who live behind it.",
            listOf(Edition("Original cut", "1080p · 5.1")),
            listOf(eps(1, listOf("Spring tide", "Gauge", "The breach", "Sandbags")), eps(2, listOf("Low water", "Salt line", "Dredging", "The inquiry", "Neap"))),
            Art("asset:" + a.getString("backdrop"), "asset:" + a.getString("thumb"), null, Framing.Clean),
        )
    }
    private val byId = all.associateBy { it.id }

    private val watch = mutableSetOf("saltroad", "glasshouse", "tessellate")
    private val prog = mapOf("perihelion" to .62f, "harbour" to .34f, "nine" to .12f, "meridian" to .48f, "ledger" to .36f) + (if (multiSeason) mapOf("tidewater" to .4f) else emptyMap())
    private val done = setOf("taurus", "kite", "understudy")
    private val thread = mapOf("harbour" to ThreadState.Waiting, "meridian" to ThreadState.TwoPlaces)
    private var ver = 0
    private var hs = HomeState.Normal
    private val recent = F.getJSONArray("RECENT").strings()
    private val foryou = F.getJSONArray("FORYOU").strings()
    private val coll = F.getJSONArray("COLL").objs()

    override fun titles() = all
    override fun title(id: String) = byId[id]
    override fun library(q: LibraryQuery): List<CinemaTitle> {
        var out = all
        if (q.kind != LibraryKind.All) out = out.filter { (it.kind == TitleKind.Film) == (q.kind == LibraryKind.Film) }
        q.genre?.let { g -> out = out.filter { it.genre == g } }
        q.source?.let { s -> out = out.filter { s in it.sources } }
        q.q?.takeIf { it.isNotBlank() }?.lowercase()?.let { n -> out = out.filter { (listOf(it.title, it.genre, it.director, it.year.toString()) + it.cast.map { c -> c.name }).joinToString(" ").lowercase().contains(n) } }
        val strip = Regex("^(The|A|An) ")
        return when (q.sort) {
            LibrarySort.Year -> out.sortedByDescending { it.year }
            LibrarySort.Recent -> out.sortedBy { (recent.indexOf(it.id) + 99) % 100 }
            LibrarySort.Title -> out.sortedBy { it.title.replace(strip, "").lowercase() }
        }
    }
    override fun lanes() = listOf(
        Lane("continue", "Continue watching", listOf("perihelion", "harbour", "meridian", "ledger", "nine").filter { (prog[it] ?: 0f) > 0f && it !in done }),
        Lane("foryou", "For you", foryou),
        Lane("programme", "Programme · " + coll[0].getString("t"), coll[0].getJSONArray("ids").strings()),
        Lane("recent", "Recently added", recent),
        Lane("collections", "Collections", coll.map { it.getJSONArray("ids").getString(0) }),
    )
    override fun progress(titleId: String): Progress? {
        val t = byId[titleId] ?: return null
        if (titleId in done) return Progress(titleId, 1f, 0, ThreadState.Watched)
        val f = prog[titleId] ?: return null
        val st = thread[titleId] ?: ThreadState.Saved
        return Progress(titleId, f, Math.round(t.runtimeMin * (1 - f)), st, if (st == ThreadState.TwoPlaces) .65f else null,
            if (t.seasons.isNotEmpty()) (if (titleId == "tidewater") 2 to 2 else 1 to (if (titleId == "harbour") 3 else 2)) else null)
    }
    override fun continueWatching() = listOf("perihelion", "harbour", "meridian", "ledger", "nine").mapNotNull { progress(it) }.filter { it.state != ThreadState.Watched }
    override fun history() = done.mapIndexed { i, id -> HistoryEntry(id, listOf("Yesterday", "Sun", "12 Nov")[i % 3], null) } + HistoryEntry("harbour", "Today", "S1 E2 · The 06:40")
    override fun watchlist() = watch.toList()
    override fun toggleWatchlist(titleId: String) { if (!watch.remove(titleId)) watch.add(titleId); ver++ }
    override fun collections() = coll.map { CinemaCollection(it.getString("id"), it.getString("t"), it.getString("type"), it.getString("scope"), it.getString("rule"), it.getJSONArray("ids").strings()) }
    override fun homes(): List<Home> {
        val h = F.getJSONObject("HOMES"); val out = mutableListOf<Home>()
        for (id in h.keys()) {
            val o = h.getJSONObject(id)
            out += Home(id, o.getString("n"), !(id == "okafor" && hs == HomeState.Degraded),
                when (o.getString("perm")) { "own" -> Permission.Own; "play" -> Permission.Play; "view" -> Permission.View; "legacy" -> Permission.Legacy; else -> Permission.None },
                o.optStr("status"), o.optStr("since"), if (o.has("libs")) o.getJSONArray("libs").pairs() else emptyList(), o.optStr("sync"), o.optStr("ident"))
        }
        return out
    }
    override fun members() = F.getJSONArray("MEMBERS").objs().map { Member(it.getString("id"), it.getString("n"), it.getString("role"), it.optBoolean("me", false)) }
    override fun devices() = F.getJSONArray("DEVICES").objs().map { Device(it.getString("id"), it.getString("n"), it.getString("kind"), it.optBoolean("here", false), it.getString("seen"), it.optStr("receiver")) }
    override fun leases() = F.getJSONArray("LEASES").objs().map { l ->
        Lease(l.getString("dev"), l.getString("id"), l.optStr("ep"),
            when (l.getString("state")) { "done" -> LeaseState.Done; "active" -> LeaseState.Active; "paused" -> LeaseState.Paused; "failed" -> LeaseState.Failed; else -> LeaseState.Queued },
            l.getString("size"), l.getString("exp"),
            when (l.getString("thread")) { "local" -> LeaseThread.Local; "offline" -> LeaseThread.Offline; "pending" -> LeaseThread.Pending; "conflict" -> LeaseThread.Conflict; else -> LeaseThread.Complete },
            l.getInt("pct"), if (l.has("pct2")) l.getInt("pct2") else null, if (l.has("dl")) l.getInt("dl") else null, l.getString("note"), l.optBoolean("expiring", false))
    }
    override fun genres() = all.map { it.genre }.distinct().sorted()
    override fun version() = ver
    override fun homeState() = hs
    override fun setHomeState(s: HomeState) { hs = s; ver++ }
}
