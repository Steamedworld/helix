package app.helix.cinema.helix

import app.helix.cinema.*
import app.helix.data.EpisodeInfo
import app.helix.data.ItemCard
import app.helix.data.WatchState
import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.time.temporal.ChronoUnit
import java.util.Locale

/** Pure mapping from the Home's shapes to the Cinema OS model (same rules as the web adapter). Unit-tested. */
object HelixMapping {
    /** Stable tint for a title without artwork colours: the same id always gets the same hue. */
    fun hueOf(id: String): Float { var h = 0L; for (ch in id) h = (h * 31 + ch.code) and 0xFFFFFFFFL; return (h % 360).toFloat() }
    fun minutes(seconds: Number?): Int { val s = seconds?.toDouble() ?: return 0; return if (s <= 0) 0 else maxOf(1, Math.round(s / 60).toInt()) }

    private fun art(poster: String?, backdrop: String?, media: (String?) -> String?): Art {
        val b = media(backdrop); val p = media(poster)
        return Art(b ?: p ?: "", b ?: p ?: "", p, if (b != null) Framing.Clean else Framing.Provisional)
    }

    fun cardToTitle(c: ItemCard, media: (String?) -> String?): CinemaTitle = CinemaTitle(
        c.id, c.title, if (c.kind == "show") TitleKind.Series else TitleKind.Film, c.genres.firstOrNull() ?: "", c.year ?: 0, minutes(c.runtimeSeconds),
        "", "", hueOf(c.id), "", "", listOf(if (c.remote) "remote" else HelixCinemaSource.HOME_ID), emptyList(), c.overview ?: "",
        art = art(c.posterUrl, c.backdropUrl, media),
    )

    fun showTitle(id: String, title: String, year: Int?, overview: String?, poster: String?, backdrop: String?, runtimeSeconds: Int?, remote: Boolean, media: (String?) -> String?) = CinemaTitle(
        id, title, TitleKind.Series, "", year ?: 0, minutes(runtimeSeconds), "", "", hueOf(id), "", "", listOf(if (remote) "remote" else HelixCinemaSource.HOME_ID), emptyList(), overview ?: "",
        art = art(poster, backdrop, media),
    )

    /** Progress from a card. Nothing is shown for a title never started; finished titles are Watched. */
    fun cardProgress(titleId: String, c: ItemCard, episode: Pair<Int, Int>? = null): Progress? {
        val p = c.progress ?: return null
        val dur = p.durationSeconds ?: c.runtimeSeconds?.toDouble() ?: 0.0
        if (p.completed) return Progress(titleId, 1f, 0, ThreadState.Watched, episode = episode)
        if (dur <= 0 || p.positionSeconds <= 0) return null
        return Progress(titleId, (p.positionSeconds / dur).toFloat().coerceAtMost(1f), maxOf(1, Math.ceil((dur - p.positionSeconds) / 60).toInt()), ThreadState.Saved, episode = episode)
    }

    fun watchProgress(titleId: String, ws: WatchState?): Progress? {
        ws ?: return null
        if (ws.completed) return Progress(titleId, 1f, 0, ThreadState.Watched)
        val d = ws.duration_seconds ?: return null
        if (d <= 0 || ws.position_seconds <= 0) return null
        return Progress(titleId, (ws.position_seconds / d).toFloat().coerceAtMost(1f), maxOf(1, Math.ceil((d - ws.position_seconds) / 60).toInt()), ThreadState.Saved)
    }

    fun episode(e: EpisodeInfo): Episode {
        val ws = e.watchState
        return Episode(e.seasonNumber ?: 0, e.episodeNumber ?: 0, e.episodeTitle ?: e.title, minutes(e.runtime), id = e.id, watched = ws?.completed == true,
            fraction = ws?.takeIf { !it.completed && (it.duration_seconds ?: 0.0) > 0 }?.let { (it.position_seconds / it.duration_seconds!!).toFloat().coerceAtMost(1f) },
            playable = e.hasPlayableFile)
    }

    /** A series resumes at the first episode with a saved place. */
    fun seriesProgress(titleId: String, all: List<Episode>): Progress? {
        val r = all.firstOrNull { (it.fraction ?: 0f) > 0f } ?: return null
        val f = r.fraction ?: return null
        return Progress(titleId, f, maxOf(1, Math.round(r.runtimeMin * (1 - f))), ThreadState.Saved, episode = r.season to r.number)
    }

    fun laneId(kind: String, id: String) = when (kind) {
        "continue" -> "continue"; "next_up" -> "nextup"; "watchlist" -> "watchlist"; "recommended" -> "foryou"; "recently_added" -> "recent"; else -> id
    }

    fun relative(iso: String?, now: Instant = Instant.now(), zone: ZoneId = ZoneId.systemDefault()): String {
        val t = runCatching { Instant.parse(iso) }.getOrNull() ?: return ""
        val days = ChronoUnit.DAYS.between(t, now)
        return when {
            days <= 0 -> "Today"
            days == 1L -> "Yesterday"
            days < 7 -> DateTimeFormatter.ofPattern("EEE", Locale.UK).withZone(zone).format(t)
            else -> DateTimeFormatter.ofPattern("d MMM", Locale.UK).withZone(zone).format(t)
        }
    }
}
