package app.helix.cast

import app.helix.network.ApiException
import kotlinx.coroutines.runBlocking
import kotlin.test.*

private class FakePlayer : ReceiverPlayer {
    var loaded: List<Any?>? = null; var playing = false; var pos = 0.0; var stopped = false; var isEnded = false
    val log = mutableListOf<String>()
    override suspend fun load(mediaItemId: String, startSeconds: Double, audioLanguage: String?, subtitleLanguage: String?) { loaded = listOf(mediaItemId, startSeconds, audioLanguage, subtitleLanguage); pos = startSeconds }
    override fun play() { playing = true; log += "play" }; override fun pause() { playing = false; log += "pause" }
    override fun seekTo(seconds: Double) { pos = seconds; log += "seek:$seconds" }; override fun stop() { playing = false; stopped = true; log += "stop" }
    override val positionSeconds get() = pos; override val durationSeconds: Double? = 5400.0; override val isPlaying get() = playing; override val ended get() = isEnded; override val failed = false
}
private class FakeApi : CastApi {
    var h = Handoff("h1", "m1", "pending", 42.0, "de", "en"); var cmd: Command? = null; var gone = false
    val statuses = mutableListOf<Triple<String, Double?, Double?>>()
    override suspend fun setReceiver(enabled: Boolean, autoAccept: Boolean) {}
    override suspend fun receivers() = listOf(Receiver("r1", "TV"))
    override suspend fun start(receiverId: String, mediaItemId: String, positionSeconds: Double, audio: String?, subtitle: String?) = h
    override suspend fun inbox() = Inbox(true, false, listOf(h)); override suspend fun get(id: String) = h
    override suspend fun respond(id: String, accept: Boolean): Handoff { h = h.copy(state = if (accept) "accepted" else "declined"); return h }
    override suspend fun status(id: String, state: String, position: Double?, duration: Double?): Handoff {
        if (gone) throw ApiException.Client(410, "gone", "handoff_ended")
        statuses += Triple(state, position, duration); h = h.copy(state = state, command = cmd); return h
    }
    override suspend fun command(id: String, type: String, value: Double?): Handoff { cmd = Command((cmd?.seq ?: 0) + 1, type, value); return h.copy(command = cmd) }
    override suspend fun returnHere(id: String) = ReturnPlace(statuses.lastOrNull()?.second ?: 42.0, statuses.isNotEmpty())
}

class CastTest {
    @Test fun thePickerAsksForDetailsWithARealQuery() = runBlocking<Unit> {
        okhttp3.mockwebserver.MockWebServer().use { srv ->
            srv.enqueue(okhttp3.mockwebserver.MockResponse().setBody("""{"ok":true,"data":[{"id":"r1","name":"TV","available":false}]}"""))
            val list = CastController(HttpCastApi(app.helix.network.HelixHttp(srv.url("/")))).pickerReceivers()
            assertFalse(list.single().available)
            val url = srv.takeRequest().requestUrl!!
            assertEquals("/api/v1/cast/receivers", url.encodedPath); assertEquals("1", url.queryParameter("includeUnavailable"))
        }
    }
    @Test fun acceptLoadsTheHandedOffTitleAtTheConfirmedPlaceWithPreferences() = runBlocking<Unit> {
        val api = FakeApi(); val p = FakePlayer(); val r = CastReceiver(api, p)
        r.accept(r.poll().handoffs.single()); assertEquals(listOf<Any?>("m1", 42.0, "de", "en"), p.loaded); assertTrue(p.playing)
    }
    @Test fun controllerCommandsAreAppliedOnceAndInOrder() = runBlocking<Unit> {
        val api = FakeApi(); val p = FakePlayer(); val r = CastReceiver(api, p); val c = CastController(api)
        val h = r.accept(api.h); c.pause(h); assertTrue(r.tick(h)); assertTrue(r.tick(h), "same command not re-applied"); c.seek(h, 900.0); assertTrue(r.tick(h))
        assertEquals(listOf("play", "pause", "seek:900.0"), p.log)
    }
    @Test fun stopAndRevocationEndPlayback() = runBlocking<Unit> {
        val api = FakeApi(); val p = FakePlayer(); val r = CastReceiver(api, p); val h = r.accept(api.h)
        api.cmd = Command(1, "stop"); assertFalse(r.tick(h)); assertTrue(p.stopped)
        val p2 = FakePlayer(); val r2 = CastReceiver(FakeApi().also { it.gone = true }, p2); assertFalse(r2.tick(Handoff("h", "m", "playing"))); assertTrue(p2.stopped)
    }
    @Test fun endOfMediaEndsTheHandoffAndReportsEnded() = runBlocking<Unit> {
        val api = FakeApi(); val p = FakePlayer(); val r = CastReceiver(api, p); val h = r.accept(api.h); p.isEnded = true
        assertFalse(r.tick(h)); assertEquals("ended", api.statuses.last().first)
    }
    @Test fun returnGivesTheLastConfirmedPlace() = runBlocking<Unit> {
        val api = FakeApi(); val p = FakePlayer(); val r = CastReceiver(api, p); val h = r.accept(api.h); p.pos = 777.0; r.tick(h)
        assertEquals(ReturnPlace(777.0, true), CastController(api).returnToThisDevice(h))
    }
}

class ConnectModelTest {
    @org.junit.Test fun olderHomeReceiverJsonStillDecodes() {
        val r = app.helix.model.HelixJson.decodeFromString(Receiver.serializer(), """{"id":"a","name":"Den TV","platform":"android_tv","autoAccept":true}""")
        org.junit.Assert.assertEquals("helix_tv", r.kind); org.junit.Assert.assertEquals("automatic", r.confirmation); org.junit.Assert.assertTrue(r.available)
    }
    @org.junit.Test fun adapterStatusDecodesWithBlocker() {
        val a = app.helix.model.HelixJson.decodeFromString(AdapterStatus.serializer(), """{"kind":"google_cast","state":"not_configured","implemented":false,"qualifiedOnHardware":false,"note":"x","blocker":"cast_app_id_not_configured"}""")
        org.junit.Assert.assertEquals("cast_app_id_not_configured", a.blocker); org.junit.Assert.assertFalse(a.qualifiedOnHardware)
    }
}
