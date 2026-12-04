package app.helix.cinema

import android.content.Context
import android.graphics.BitmapFactory
import android.util.LruCache
import androidx.compose.foundation.Image
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

/**
 * Small bitmap loader for artwork: decodes `asset:`, `file:` or (through [remote]) `http(s):` URIs, down-sampled, behind an LRU cache.
 * (No image library: keeps dependencies minimal and lets screenshot tests preload deterministically.)
 */
object ArtCache {
    private val cache = object : LruCache<String, ImageBitmap>(48 * 1024 * 1024) {
        override fun sizeOf(key: String, value: ImageBitmap) = value.width * value.height * 4
    }
    fun peek(uri: String, width: Int): ImageBitmap? = cache.get("$uri@$width")

    /**
     * Fetches `http(s)` artwork for production hosts (the Home's image URLs). Null in review builds, which only use
     * bundled assets; remote URIs then draw nothing rather than anything invented.
     */
    @Volatile var remote: ((String) -> ByteArray?)? = null

    fun load(ctx: Context, uri: String, width: Int): ImageBitmap? {
        cache.get("$uri@$width")?.let { return it }
        val bytes = if (uri.startsWith("http://") || uri.startsWith("https://")) (runCatching { remote?.invoke(uri) }.getOrNull() ?: return null) else null
        val open = { if (bytes != null) bytes.inputStream() else if (uri.startsWith("asset:")) ctx.assets.open(uri.removePrefix("asset:")) else java.io.File(uri.removePrefix("file:")).inputStream() }
        val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        runCatching { open().use { BitmapFactory.decodeStream(it, null, bounds) } }
        var sample = 1
        while (bounds.outWidth / (sample * 2) >= width && sample < 8) sample *= 2
        val opts = BitmapFactory.Options().apply { inSampleSize = sample }
        val bmp = runCatching { open().use { BitmapFactory.decodeStream(it, null, opts) } }.getOrNull()?.asImageBitmap() ?: return null
        cache.put("$uri@$width", bmp)
        return bmp
    }
}

/** Screenshot tests set this so artwork decodes synchronously (deterministic frames). */
val LocalArtSync = androidx.compose.runtime.staticCompositionLocalOf { false }

/** Artwork fill. `decodeWidth` bounds memory (px): thumbs 480, posters 520, backdrops 1280. */
@Composable
fun ArtImage(uri: String?, modifier: Modifier = Modifier, decodeWidth: Int = 960, alignment: Alignment = Alignment.Center, scale: ContentScale = ContentScale.Crop, alpha: Float = 1f) {
    if (uri.isNullOrBlank()) return
    val ctx = LocalContext.current.applicationContext
    val sync = LocalArtSync.current
    val bmp by produceState<ImageBitmap?>(ArtCache.peek(uri, decodeWidth) ?: if (sync) ArtCache.load(ctx, uri, decodeWidth) else null, uri, decodeWidth) {
        // The slot may be reused for a different title: drop the previous bitmap before loading the new one.
        value = ArtCache.peek(uri, decodeWidth)
        if (value == null) value = withContext(Dispatchers.IO) { ArtCache.load(ctx, uri, decodeWidth) }
    }
    bmp?.let { Image(it, null, modifier, alignment = alignment, contentScale = scale, alpha = alpha) }
}
