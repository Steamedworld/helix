package app.helix.android

import android.content.Context
import android.hardware.display.DisplayManager
import android.media.MediaCodecList
import android.os.Build
import android.view.Display
import app.helix.data.ClientProfile
import app.helix.playback.CapabilityProfile

/** What this device can ACTUALLY decode, asked of the platform's codec list (not assumed). */
object DeviceProfile {
    fun decoderMimeTypes(): List<String> =
        MediaCodecList(MediaCodecList.REGULAR_CODECS).codecInfos.filter { !it.isEncoder }.flatMap { it.supportedTypes.toList() }.distinct()

    fun maxDecodableHeight(): Int? = runCatching {
        MediaCodecList(MediaCodecList.REGULAR_CODECS).codecInfos.filter { !it.isEncoder && "video/avc" in it.supportedTypes.map(String::lowercase) }
            .mapNotNull { it.getCapabilitiesForType("video/avc").videoCapabilities?.supportedHeights?.upper }.maxOrNull()
    }.getOrNull()

    /** Advertised HDR support only. The Home still tone-maps unless this is true; real HDR output is a separate physical check. */
    fun displayHdr(context: Context): Boolean = Build.VERSION.SDK_INT >= 24 && runCatching {
        val d = (context.getSystemService(Context.DISPLAY_SERVICE) as DisplayManager).getDisplay(Display.DEFAULT_DISPLAY)
        d.hdrCapabilities?.supportedHdrTypes?.isNotEmpty() == true &&
            "video/hevc" in decoderMimeTypes().map(String::lowercase)
    }.getOrDefault(false)

    fun build(context: Context): ClientProfile = CapabilityProfile.build(decoderMimeTypes(), maxDecodableHeight()?.let { minOf(it, 2160) }, displayHdr(context))
}
