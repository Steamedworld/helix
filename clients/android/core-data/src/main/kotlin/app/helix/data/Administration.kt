package app.helix.data

import kotlinx.serialization.Serializable

/**
 * Wave IX-A: read-only Home health for phone and tablet (docs/wave-ix/NATIVE_API.md). Wire types mirror
 * `packages/frontend/src/api/administration.ts` for `GET /api/v1/admin/health/summary` and `/findings`. Every field the Home may omit has a
 * default so an older or newer Home never breaks decoding. Administrators only: the Home answers 403 to anyone else.
 *
 * Nothing here ranks, resolves, acknowledges or acts. Changing anything (acknowledge, snooze, run a check, any maintenance action,
 * backups, schedules) is web-only by design; this file has no write call and [HelixApi] exposes none for administration.
 */
@Serializable data class AdminRemedy(val label: String = "", val guidance: String = "", val actionId: String? = null)
@Serializable data class AdminFinding(
    val id: String, val ruleId: String = "", val subjectKind: String = "", val subjectLabel: String = "", val severity: String = "info", val status: String = "open",
    val title: String = "", val explanation: String = "", val uncertainty: List<String> = emptyList(), val remedies: List<AdminRemedy> = emptyList(),
    val observedAt: String = "", val firstSeenAt: String = "", val lastSeenAt: String = "", val verification: String = "current", val snoozedUntil: String? = null,
)
@Serializable data class AdminSeverityCounts(val action: Int = 0, val attention: Int = 0, val info: Int = 0)
@Serializable data class AdminCounts(
    val open: Int = 0, val acknowledged: Int = 0, val snoozed: Int = 0, val resolved: Int = 0, val unresolved: Int = 0,
    val bySeverity: AdminSeverityCounts = AdminSeverityCounts(), val unverified: Int = 0,
)
@Serializable data class AdminProbeResult(val status: String = "unknown", val errorCode: String? = null, val truncated: Boolean = false)
@Serializable data class AdminLastCheck(
    val startedAt: String = "", val finishedAt: String? = null, val outcome: String = "", val trigger: String = "", val probes: Map<String, AdminProbeResult> = emptyMap(),
)
@Serializable data class AdminHealthSummary(
    val generatedAt: String = "", val status: String = "unknown", val summary: AdminCounts = AdminCounts(),
    val attention: List<AdminFinding> = emptyList(), val lastCheck: AdminLastCheck? = null,
)
@Serializable data class AdminFindingList(val findings: List<AdminFinding> = emptyList(), val total: Int = 0)

/** How sure the Home is. [Unknown] means no check has completed: it is never shown as healthy. */
enum class HealthTone { Unknown, Ok, Attention, Action, Unverified }

data class FindingView(val id: String, val title: String, val subject: String, val severity: String, val severityLabel: String, val acknowledged: Boolean, val snoozed: Boolean, val lastKnownOnly: Boolean, val explanation: String, val uncertainty: List<String>, val guidance: List<String>)
data class CheckView(val name: String, val result: String)
/** Everything the phone shows on the Home health screen, decided here from the Home's own answer and nowhere else. */
data class HomeHealthView(
    val tone: HealthTone, val headline: String, val counts: String, val lastCheckAt: String?, val checks: List<CheckView>, val findings: List<FindingView>,
)

/** The words match the web console's Overview so a phone and the web never describe the same facts differently. */
object HomeHealthText {
    val headlines: Map<String, String> = mapOf(
        "unknown" to "Not checked yet. Helix has not looked, so this is unknown rather than healthy.",
        "ok" to "Everything Helix checked looks fine.",
        "attention" to "Some things are worth a look.",
        "action" to "Something needs you.",
        "unverified" to "The last check could not finish, so the last known state is shown.",
    )
    val severityLabels = mapOf("action" to "NEEDS YOU", "attention" to "WORTH A LOOK", "info" to "FOR INFORMATION")
    private val rank = mapOf("action" to 0, "attention" to 1, "info" to 2)

    /** "just now", "12 min ago", "3 h ago", "2 days ago"; an unreadable time is said to be unknown rather than guessed. */
    fun ago(iso: String?, nowMs: Long): String {
        val t = iso?.let { runCatching { java.time.Instant.parse(it).toEpochMilli() }.getOrNull() } ?: return "at an unknown time"
        val m = (nowMs - t) / 60_000
        return when { m < 1 -> "just now"; m < 60 -> "$m min ago"; m < 48 * 60 -> "${m / 60} h ago"; else -> "${m / 1440} days ago" }
    }

    fun tone(status: String) = when (status) { "ok" -> HealthTone.Ok; "attention" -> HealthTone.Attention; "action" -> HealthTone.Action; "unverified" -> HealthTone.Unverified; else -> HealthTone.Unknown }

    fun finding(f: AdminFinding) = FindingView(
        f.id, f.title, f.subjectLabel, f.severity, severityLabels[f.severity] ?: f.severity.uppercase(), f.status == "acknowledged", f.status == "snoozed",
        f.verification != "current", f.explanation, f.uncertainty, f.remedies.map { it.guidance }.filter { it.isNotBlank() },
    )

    /**
     * [status] arrives from the Home already decided: an unknown or unrecognised status reads as unknown, never as ok.
     * The findings list is shown in the Home's order of urgency (needs you, worth a look, information), oldest first.
     */
    fun view(s: AdminHealthSummary, findings: List<AdminFinding> = s.attention): HomeHealthView {
        val known = headlines.containsKey(s.status)
        val status = if (known) s.status else "unknown"
        val c = s.summary
        val counts = "${c.unresolved} unresolved: ${c.bySeverity.action} need you, ${c.bySeverity.attention} worth a look, ${c.bySeverity.info} for information." +
            (if (c.unverified > 0) " ${c.unverified} could not be re-checked last time." else "")
        val checks = s.lastCheck?.probes?.toSortedMap()?.map { (k, v) ->
            CheckView(k, v.status + (v.errorCode?.let { " · ${it.replace('_', ' ')}" } ?: "") + (if (v.truncated) " · partial" else ""))
        }.orEmpty()
        val ordered = findings.sortedWith(compareBy({ rank[it.severity] ?: 3 }, { it.firstSeenAt }))
        return HomeHealthView(tone(status), headlines.getValue(status), counts, s.lastCheck?.let { it.finishedAt ?: it.startedAt }, checks, ordered.map(::finding))
    }
}
