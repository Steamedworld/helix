package app.helix.cast

import app.helix.auth.*
import app.helix.data.HelixApi
import app.helix.model.DeviceInfo
import app.helix.network.*
import kotlinx.coroutines.runBlocking
import org.junit.jupiter.api.Tag
import org.junit.jupiter.api.Test
import kotlin.test.*

/** Controller (phone session) and receiver (TV session) against a REAL isolated Home. Software qualification; no Chromecast and no physical TV. */
@Tag("real-home")
class RealHomeCastQualificationTest {
    private val url = System.getenv("HELIX_QUALIFY_URL").orEmpty(); private val pw = System.getenv("HELIX_QUALIFY_PASSWORD").orEmpty()
    private val dev = DevelopmentExceptions(setOf("127.0.0.1"))
    private suspend fun session(user: String, name: String, platform: String): SessionManager {
        check(url.isNotEmpty() && pw.isNotEmpty()) { "HELIX_QUALIFY_* not set" }
        return SessionManager(HomeAddress.parse(url, dev), InMemoryTokenStore()).also { it.signIn(user, pw, DeviceInfo(name, platform)) }
    }
    private class TvPlayer : ReceiverPlayer {
        var loaded: String? = null; var start = 0.0; var playing = false; var pos = 0.0; var stopped = false
        override suspend fun load(mediaItemId: String, startSeconds: Double, audioLanguage: String?, subtitleLanguage: String?) { loaded = mediaItemId; start = startSeconds; pos = startSeconds }
        override fun play() { playing = true }; override fun pause() { playing = false }; override fun seekTo(seconds: Double) { pos = seconds }; override fun stop() { playing = false; stopped = true }
        override val positionSeconds get() = pos; override val durationSeconds: Double? = 8.0; override val isPlaying get() = playing; override val ended = false; override val failed = false
    }

    @Test fun phoneHandsOffToTvControlsItAndTakesItBack() = runBlocking<Unit> {
        val phone = session("qalice", "Qual phone", "android_phone"); val tvSession = session("qalice", "Qual TV", "android_tv"); val other = session("qbob", "Bob TV", "android_tv")
        val item = HelixApi(phone.http).search(q = "qualification").items.single { it.kind == "movie" }
        val tv = CastReceiver(HttpCastApi(tvSession.http), TvPlayer().also { }); val tvPlayer = TvPlayer(); val receiver = CastReceiver(HttpCastApi(tvSession.http), tvPlayer)
        CastReceiver(HttpCastApi(other.http), TvPlayer()).enable()
        val controller = CastController(HttpCastApi(phone.http))
        assertTrue(controller.receivers().isEmpty(), "no receiver until a TV opts in"); receiver.enable(); receiver.poll()
        val rcv = controller.receivers().single(); assertEquals("Qual TV", rcv.name)
        val h = controller.handOff(rcv, item.id, 3.5, "en", null)
        val pending = receiver.poll().handoffs.single(); assertEquals(h.id, pending.id); assertEquals(3.5, pending.startSeconds)
        assertNull(tvPlayer.loaded, "nothing plays before the TV accepts")
        receiver.accept(pending); assertEquals(item.id, tvPlayer.loaded); assertEquals(3.5, tvPlayer.start)
        assertTrue(receiver.tick(pending)); controller.pause(h); assertTrue(receiver.tick(pending)); assertFalse(tvPlayer.playing)
        controller.seek(h, 6.0); receiver.tick(pending); assertEquals(6.0, tvPlayer.pos); receiver.tick(pending)
        assertEquals(6.0, controller.status(h).positionSeconds)
        val back = controller.returnToThisDevice(h); assertEquals(ReturnPlace(6.0, true), back)
        assertFalse(receiver.tick(pending)); assertTrue(tvPlayer.stopped)
        // the member's other devices cannot be reached by someone else
        assertTrue(CastController(HttpCastApi(session("qbob", "Bob phone", "android_phone").http)).receivers().none { it.name == "Qual TV" })
        assertFailsWith<ApiException> { CastController(HttpCastApi(session("qbob", "Bob phone 2", "android_phone").http)).handOff(rcv, item.id, 0.0) }
        tv.hashCode()
    }
}
