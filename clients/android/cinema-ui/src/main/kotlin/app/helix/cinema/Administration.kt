package app.helix.cinema

/**
 * Wave IX: read-only Home health for phone and tablet. Administrators only; the Home decides who may read it (403 otherwise, shown as [Intel.Off]).
 *
 * Rules that hold for every implementation:
 *  - Everything shown comes from the Home's answer. Nothing is counted, ranked, resolved, acknowledged or invented here, and nothing here can
 *    change the Home: acknowledging, snoozing, running a check or any maintenance action is done in Helix Control on the web.
 *  - [HealthLevel.Unknown] means no check has completed. It is never presented as healthy.
 */
enum class HealthLevel { Unknown, Ok, Attention, Action, Unverified }

data class HealthFinding(
    val id: String, val title: String, val subject: String, val severityLabel: String, val severity: String,
    val acknowledged: Boolean, val snoozed: Boolean, val lastKnownOnly: Boolean, val explanation: String, val uncertainty: List<String>, val guidance: List<String>,
)
data class HealthCheck(val name: String, val result: String)
data class HomeHealth(val level: HealthLevel, val headline: String, val counts: String, val lastChecked: String?, val checks: List<HealthCheck>, val findings: List<HealthFinding>)

interface AdministrationSource {
    /** The Home's own account of its health. [Intel.Off] when the signed-in member is not an administrator or the Home predates Wave IX. */
    suspend fun health(): Intel<HomeHealth>
}

/** Review builds and Homes that are not connected: nothing is fabricated. */
object NoAdministration : AdministrationSource {
    override suspend fun health(): Intel<HomeHealth> = Intel.Off("Home health needs a connected Home and an administrator account.")
}
