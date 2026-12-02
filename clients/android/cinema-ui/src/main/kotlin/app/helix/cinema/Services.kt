package app.helix.cinema

import androidx.compose.runtime.staticCompositionLocalOf
import kotlinx.coroutines.awaitCancellation

/**
 * Presentation-facing timing hooks for behaviour that is SIMULATED in review builds
 * (playback position, download progress, Connect handshake, splash and control auto-hide).
 *
 * Screens depend only on this interface. The demonstration implementation lives in :cinema-demo;
 * integration supplies one backed by Media3, the download workers and federation. The default is
 * inert: nothing advances unless a host provides a real or demo implementation, so :cinema-ui
 * never fabricates progress on its own.
 */
interface CinemaServices {
    /** Suspends until one second of media time has elapsed. */
    suspend fun playbackTick()
    /** Suspends until the next download progress step; returns the percentage points gained. */
    suspend fun downloadStep(): Int
    /** Suspends until a Helix Connect session has become live. */
    suspend fun connectHandshake()
    /** Suspends for the launch splash dwell. */
    suspend fun launchDwell()
    /** Suspends until transport controls should hide. */
    suspend fun controlsIdle()
}

/** Inert default: never advances. Used when a host provides no services. */
object InertServices : CinemaServices {
    override suspend fun playbackTick() = awaitCancellation()
    override suspend fun downloadStep(): Int = awaitCancellation()
    override suspend fun connectHandshake() = awaitCancellation()
    override suspend fun launchDwell() = awaitCancellation()
    override suspend fun controlsIdle() = awaitCancellation()
}

val LocalCinemaServices = staticCompositionLocalOf<CinemaServices> { InertServices }
