package app.helix.android

import android.content.Context
import android.net.Uri
import androidx.media3.common.*
import androidx.media3.datasource.DefaultDataSource
import androidx.media3.datasource.okhttp.OkHttpDataSource
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory
import app.helix.playback.EngineEvent
import app.helix.playback.PlayerEngine
import okhttp3.OkHttpClient

/** AndroidX Media3 implementation of the shared [PlayerEngine] seam. Direct, remuxed and converted streams all arrive as plain URLs. */
class Media3Engine(context: Context, client: OkHttpClient) : PlayerEngine {
    val player: ExoPlayer = ExoPlayer.Builder(context)
        // DefaultDataSource reads downloaded copies (file://) itself and hands every http(s) URL to our OkHttp client.
        .setMediaSourceFactory(DefaultMediaSourceFactory(DefaultDataSource.Factory(context, OkHttpDataSource.Factory(client))))
        .setAudioAttributes(AudioAttributes.Builder().setUsage(C.USAGE_MEDIA).setContentType(C.AUDIO_CONTENT_TYPE_MOVIE).build(), /* handleAudioFocus = */ true)
        .setHandleAudioBecomingNoisy(true)
        .build()

    override var listener: ((EngineEvent) -> Unit)? = null
    private var currentUrl: String? = null

    init {
        player.addListener(object : Player.Listener {
            override fun onIsPlayingChanged(isPlaying: Boolean) { listener?.invoke(EngineEvent.IsPlaying(isPlaying, player.currentPosition)) }
            override fun onPlaybackStateChanged(state: Int) {
                when (state) {
                    Player.STATE_BUFFERING -> listener?.invoke(EngineEvent.Buffering)
                    Player.STATE_READY -> listener?.invoke(EngineEvent.Ready)
                    Player.STATE_ENDED -> listener?.invoke(EngineEvent.Ended)
                }
            }
            override fun onPlayerError(error: PlaybackException) { listener?.invoke(EngineEvent.Error(isRecoverable(error), error.errorCodeName)) }
        })
    }

    override val positionMs get() = player.currentPosition
    override val durationMs get() = player.duration.takeIf { it != C.TIME_UNSET } ?: 0L

    override fun prepare(url: String, startMs: Long, subtitleUrl: String?, subtitleForced: Boolean) {
        currentUrl = url
        player.setMediaItem(item(url, subtitleUrl, subtitleForced), startMs)
        player.prepare()
    }
    override fun play() { player.play() }
    override fun pause() { player.pause() }
    override fun seekTo(ms: Long) { player.seekTo(ms) }

    override fun selectAudio(index: Int) {
        val groups = player.currentTracks.groups.filter { it.type == C.TRACK_TYPE_AUDIO }
        val g = groups.getOrNull(index) ?: return
        player.trackSelectionParameters = player.trackSelectionParameters.buildUpon()
            .setOverrideForType(TrackSelectionOverride(g.mediaTrackGroup, 0)).build()
    }

    override fun selectSubtitle(url: String?) {
        val url0 = currentUrl ?: return
        val pos = player.currentPosition; val wasPlaying = player.isPlaying
        player.trackSelectionParameters = player.trackSelectionParameters.buildUpon().setTrackTypeDisabled(C.TRACK_TYPE_TEXT, url == null).build()
        if (url != null) { player.setMediaItem(item(url0, url, false), pos); player.prepare(); player.playWhenReady = wasPlaying }
    }

    override fun release() { player.release() }

    private fun item(url: String, sub: String?, forced: Boolean): MediaItem {
        val b = MediaItem.Builder().setUri(Uri.parse(url))
        if (sub != null) b.setSubtitleConfigurations(listOf(
            MediaItem.SubtitleConfiguration.Builder(Uri.parse(sub)).setMimeType(MimeTypes.TEXT_VTT)
                .setSelectionFlags(if (forced) C.SELECTION_FLAG_FORCED or C.SELECTION_FLAG_DEFAULT else C.SELECTION_FLAG_DEFAULT).build()))
        return b.build()
    }

    companion object {
        /** Network/expired-URL class errors are worth a fresh decision; format/decoder errors are not. */
        fun isRecoverable(e: PlaybackException) = when (e.errorCode) {
            PlaybackException.ERROR_CODE_IO_NETWORK_CONNECTION_FAILED, PlaybackException.ERROR_CODE_IO_NETWORK_CONNECTION_TIMEOUT,
            PlaybackException.ERROR_CODE_IO_BAD_HTTP_STATUS, PlaybackException.ERROR_CODE_IO_UNSPECIFIED, PlaybackException.ERROR_CODE_TIMEOUT,
            PlaybackException.ERROR_CODE_BEHIND_LIVE_WINDOW, PlaybackException.ERROR_CODE_IO_READ_POSITION_OUT_OF_RANGE -> true
            else -> false
        }
    }
}
