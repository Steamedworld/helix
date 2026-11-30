package app.helix.playback

/** What the Home needs to know about this device. Built from the decoders the platform actually reports. */
object CapabilityProfile {
    private val videoByMime = mapOf("video/avc" to "h264", "video/hevc" to "hevc", "video/x-vnd.on2.vp9" to "vp9", "video/av01" to "av1", "video/x-vnd.on2.vp8" to "vp8")
    private val audioByMime = mapOf(
        "audio/mp4a-latm" to "aac", "audio/ac3" to "ac3", "audio/eac3" to "eac3", "audio/opus" to "opus",
        "audio/flac" to "flac", "audio/mpeg" to "mp3", "audio/vorbis" to "vorbis", "audio/true-hd" to "truehd", "audio/vnd.dts" to "dts",
    )
    /** Containers the Media3 extractors handle. Not device dependent. */
    val containers = listOf("mp4", "mkv", "webm", "ts")

    /** [decoderMimeTypes]: MIME types for which a decoder exists on this device. [displayIsHdr]: display + decoder can show HDR10. */
    fun build(decoderMimeTypes: Collection<String>, maxHeight: Int?, displayIsHdr: Boolean) = app.helix.data.ClientProfile(
        containers = containers,
        videoCodecs = decoderMimeTypes.mapNotNull { videoByMime[it.lowercase()] }.distinct().sorted(),
        audioCodecs = decoderMimeTypes.mapNotNull { audioByMime[it.lowercase()] }.distinct().sorted(),
        maxHeight = maxHeight, hdr = displayIsHdr,
    )
}

sealed interface EngineEvent {
    /** The player rendered/started playing (true) or stopped (false) at [positionMs]. */
    data class IsPlaying(val playing: Boolean, val positionMs: Long) : EngineEvent
    data object Buffering : EngineEvent
    data object Ready : EngineEvent
    data object Ended : EngineEvent
    /** [recoverable]: worth retrying (network/expired URL). Unrecoverable: unsupported format etc. */
    data class Error(val recoverable: Boolean, val code: String) : EngineEvent
}

/** Platform seam. The Android implementation wraps AndroidX Media3 ExoPlayer; tests use a fake. */
interface PlayerEngine {
    var listener: ((EngineEvent) -> Unit)?
    val positionMs: Long
    val durationMs: Long
    fun prepare(url: String, startMs: Long, subtitleUrl: String?, subtitleForced: Boolean)
    fun play()
    fun pause()
    fun seekTo(ms: Long)
    /** Index within the file's audio tracks, as listed by the playback decision. */
    fun selectAudio(index: Int)
    fun selectSubtitle(url: String?)
    fun release()
}
