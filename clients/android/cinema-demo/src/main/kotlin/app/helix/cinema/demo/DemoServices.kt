package app.helix.cinema.demo

import app.helix.cinema.CinemaServices
import kotlinx.coroutines.delay

/** Demonstration timing for review builds only. Nothing is played, downloaded or connected. */
object DemoServices : CinemaServices {
    override suspend fun playbackTick() = delay(1000)
    override suspend fun downloadStep(): Int { delay(900); return 9 }
    override suspend fun connectHandshake() = delay(1400)
    override suspend fun launchDwell() = delay(1700)
    override suspend fun controlsIdle() = delay(3500)
}
