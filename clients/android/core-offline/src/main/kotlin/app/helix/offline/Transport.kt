package app.helix.offline

import app.helix.network.ApiException
import app.helix.network.BearerProvider
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.withContext
import okhttp3.HttpUrl
import okhttp3.OkHttpClient
import okhttp3.Request
import java.io.File
import java.io.IOException
import java.io.RandomAccessFile
import java.net.SocketTimeoutException
import java.util.concurrent.TimeUnit
import kotlin.coroutines.coroutineContext

/** Where a transfer's bytes go. [length] is how much it already holds, so the transfer resumes from there. */
interface ByteSink : java.io.Closeable {
    val length: Long
    /** Discard everything: the Home is sending the file again from the beginning. */
    fun restart()
    fun write(b: ByteArray, off: Int, len: Int)
}

/** The Home sent more bytes than it authorized; nothing past the authorized size is ever stored. */
class SinkOverflow : IOException("media_oversize")

/** This device could not store the bytes (usually no space left). Not a network problem, so not retried by itself. */
class SinkFailure(cause: IOException) : IOException("media_write_failed: ${cause.message}", cause)

/** Plaintext sink, used only where no vault is configured (JVM tests and tools). */
class FileSink(file: File, private val expected: Long) : ByteSink {
    private val out = RandomAccessFile(file.apply { parentFile.mkdirs() }, "rw").apply { seek(length()) }
    override val length: Long get() = out.length()
    override fun restart() { out.setLength(0); out.seek(0) }
    override fun write(b: ByteArray, off: Int, len: Int) { if (length + len > expected) throw SinkOverflow(); out.write(b, off, len) }
    override fun close() = out.close()
}

/** Moves the bytes of an authorized copy into [ByteSink], resuming at its current length. */
interface DownloadTransport {
    /** Returns true when the whole file is now in [sink]; false when stopped early by [shouldStop]. */
    suspend fun fetch(fileUrl: String, sink: ByteSink, expectedSize: Long, shouldStop: () -> Boolean, onBytes: (Long) -> Unit): Boolean
}

/**
 * OkHttp ranged transfer. The device's own access token authenticates it (refreshed once on 401); no URL carries a
 * credential. Redirects are not followed and TLS validation is the platform default.
 */
class OkHttpTransport(private val base: HttpUrl, private val bearer: BearerProvider, client: OkHttpClient? = null) : DownloadTransport {
    private val http = (client ?: OkHttpClient()).newBuilder().followRedirects(false).followSslRedirects(false)
        .connectTimeout(10, TimeUnit.SECONDS).readTimeout(30, TimeUnit.SECONDS).callTimeout(0, TimeUnit.SECONDS).build()

    override suspend fun fetch(fileUrl: String, sink: ByteSink, expectedSize: Long, shouldStop: () -> Boolean, onBytes: (Long) -> Unit): Boolean = withContext(Dispatchers.IO) {
        require(!fileUrl.contains("://") && fileUrl.startsWith("/")) { "file url must be a path on the Home" }
        val url = base.newBuilder().encodedPath(fileUrl).build()
        var token = bearer.accessToken(); var refreshed = false
        while (true) {
            val have = sink.length
            if (have >= expectedSize) return@withContext true
            val rb = Request.Builder().url(url).header("Accept", "*/*")
            if (token != null) rb.header("Authorization", "Bearer $token")
            if (have > 0) rb.header("Range", "bytes=$have-")
            val call = http.newCall(rb.build())
            coroutineContext[kotlinx.coroutines.Job]?.invokeOnCompletion { if (it != null) call.cancel() }
            try {
                call.execute().use { r ->
                    when {
                        r.code == 401 && !refreshed && token != null -> { refreshed = true; token = bearer.refreshAfterUnauthorized(token!!) ?: throw ApiException.SessionEnded(); null }
                        r.code == 401 -> throw ApiException.SessionEnded()
                        r.code == 200 || r.code == 206 -> {
                            // A 200 to a ranged request means the Home restarted from byte 0: start the copy over.
                            val restart = r.code == 200 && have > 0
                            if (r.code == 206) {
                                val start = Regex("""bytes (\d+)-""").find(r.header("Content-Range").orEmpty())?.groupValues?.get(1)?.toLongOrNull()
                                if (start != have) throw IOException("unexpected range")
                            }
                            if (restart) sink.restart()
                            val src = r.body!!.byteStream(); val buf = ByteArray(64 * 1024)
                            while (true) {
                                coroutineContext.ensureActive()
                                if (shouldStop()) return@withContext false
                                val n = src.read(buf); if (n < 0) break
                                try { sink.write(buf, 0, n) } catch (e: SinkOverflow) { throw e } catch (e: IOException) { throw SinkFailure(e) }
                                onBytes(n.toLong())
                            }
                            return@withContext sink.length >= expectedSize
                        }
                        else -> throw map(r.code, r.body?.string().orEmpty())
                    }
                }
            } catch (e: SocketTimeoutException) { throw ApiException.Timeout(e) }
            catch (e: ApiException) { throw e }
            catch (e: SinkOverflow) { throw e }
            catch (e: SinkFailure) { throw e }
            catch (e: IOException) { if (e.message == "unexpected range") throw e; throw ApiException.Offline(e) }
        }
        false
    }

    private fun map(status: Int, body: String): ApiException {
        val code = Regex(""""code"\s*:\s*"([a-z_]+)"""").find(body)?.groupValues?.get(1)
        return when (status) {
            403 -> ApiException.Forbidden("Not authorized to download this.", code)
            404 -> ApiException.NotFound("Download not found")
            429 -> ApiException.RateLimited(null)
            else -> if (status >= 500) ApiException.Server(status, "Home error") else ApiException.Client(status, "Request failed ($status)", code)
        }
    }
}
