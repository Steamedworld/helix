package app.helix.cinema.helix

import app.helix.cinema.*
import app.helix.data.HelixApi
import app.helix.data.HealthTone
import app.helix.data.HomeHealthText
import app.helix.network.ApiException
import kotlinx.coroutines.CancellationException

/**
 * Production [AdministrationSource]: two read-only GETs (`/api/v1/admin/health/summary` and `/findings`) mapped field for field onto the
 * presentation contract. The wording and ordering come from [HomeHealthText] in core-data, which is tested against the web console's own text
 * and the Home's real wire output. It holds no state, decides nothing and has no write path.
 */
class HelixAdministration(private val api: HelixApi, private val now: () -> Long = System::currentTimeMillis) : AdministrationSource {
    override suspend fun health(): Intel<HomeHealth> = try {
        val summary = api.adminHealthSummary()
        // The findings list is what the web lists. If it cannot be read, the summary's own newest findings are shown rather than nothing.
        val findings = try { api.adminFindings().findings } catch (e: CancellationException) { throw e } catch (_: Exception) { summary.attention }
        val v = HomeHealthText.view(summary, findings)
        Intel.Ok(HomeHealth(
            when (v.tone) { HealthTone.Unknown -> HealthLevel.Unknown; HealthTone.Ok -> HealthLevel.Ok; HealthTone.Attention -> HealthLevel.Attention; HealthTone.Action -> HealthLevel.Action; HealthTone.Unverified -> HealthLevel.Unverified },
            v.headline, v.counts, v.lastCheckAt?.let { HomeHealthText.ago(it, now()) }, v.checks.map { HealthCheck(it.name, it.result) },
            v.findings.map { HealthFinding(it.id, it.title, it.subject, it.severityLabel, it.severity, it.acknowledged, it.snoozed, it.lastKnownOnly, it.explanation, it.uncertainty, it.guidance) },
        ))
    } catch (e: CancellationException) { throw e }
    // Not an administrator, or a Home from before Wave IX: the screen is simply not offered. Never shown as "healthy".
    catch (_: ApiException.Forbidden) { Intel.Off() }
    catch (_: ApiException.NotFound) { Intel.Off() }
    catch (_: ApiException.Unauthorized) { Intel.Failed("Your session has ended. Please sign in again.") }
    catch (_: ApiException.SessionEnded) { Intel.Failed("Your session has ended. Please sign in again.") }
    catch (e: ApiException.Offline) { Intel.Failed(e.message ?: "Can’t reach your Home.") }
    catch (e: ApiException.Timeout) { Intel.Failed(e.message ?: "Your Home took too long to respond.") }
    catch (_: Exception) { Intel.Failed("The Home could not answer that. Nothing was guessed in its place.") }
}
