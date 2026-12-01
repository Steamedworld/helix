package app.helix.network

import app.helix.model.ErrorEnvelope
import app.helix.model.HelixJson
import kotlinx.coroutines.CancellableContinuation
import kotlinx.coroutines.delay
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.serialization.DeserializationStrategy
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.jsonObject
import okhttp3.Call
import okhttp3.Callback
import okhttp3.HttpUrl
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import okhttp3.Response
import java.io.IOException
import java.net.SocketTimeoutException
import java.util.concurrent.TimeUnit
import kotlin.coroutines.resumeWithException

/** Supplies the bearer for a request, and recovers from a 401. Implemented by the auth module. */
interface BearerProvider {
    suspend fun accessToken(): String?
    /** Called once after a 401 with the token that was rejected. Returns a fresh token, or null if the session ended. */
    suspend fun refreshAfterUnauthorized(rejected: String): String?
}

data class RetryPolicy(val maxAttempts: Int = 3, val baseDelayMs: Long = 250, val maxDelayMs: Long = 2_000)

/**
 * Minimal, safe HTTP layer for Helix Homes.
 *  - Base URL is validated by [HomeAddress]; certificate validation is the platform default and cannot be
 *    disabled through this class.
 *  - The Authorization header is set ONLY from [BearerProvider]; callers cannot inject credentials, so
 *    federation credentials can never ride along.
 *  - Redirects are not followed (no https→http downgrade, no credential forwarding to another host).
 *  - Idempotent GETs retry a bounded number of times on transport failures and 502/503/504; everything else
 *    is attempted once.
 *  - Coroutine cancellation cancels the in-flight OkHttp call.
 */
class HelixHttp(
    val baseUrl: HttpUrl,
    private val bearer: BearerProvider? = null,
    private val retry: RetryPolicy = RetryPolicy(),
    client: OkHttpClient? = null,
) {
    private val http: OkHttpClient = (client ?: OkHttpClient()).newBuilder()
        .followRedirects(false).followSslRedirects(false)
        .connectTimeout(10, TimeUnit.SECONDS).readTimeout(30, TimeUnit.SECONDS).writeTimeout(30, TimeUnit.SECONDS)
        .callTimeout(60, TimeUnit.SECONDS)
        .build()

    fun url(path: String, query: Map<String, String> = emptyMap()): HttpUrl {
        require(!path.contains("://") && !path.startsWith("//")) { "path must be relative" }
        val b = baseUrl.newBuilder()
        path.trim('/').split('/').filter { it.isNotEmpty() }.forEach { b.addPathSegment(it) }
        query.forEach { (k, v) -> b.addQueryParameter(k, v) }
        return b.build()
    }

    suspend fun <T> get(path: String, deserializer: DeserializationStrategy<T>, query: Map<String, String> = emptyMap(), authenticated: Boolean = true): T =
        send("GET", path, null, deserializer, query, authenticated)

    suspend fun <T> post(path: String, body: String?, deserializer: DeserializationStrategy<T>, authenticated: Boolean = true): T =
        send("POST", path, body ?: "{}", deserializer, emptyMap(), authenticated)

    suspend fun <T> put(path: String, body: String, deserializer: DeserializationStrategy<T>): T =
        send("PUT", path, body, deserializer, emptyMap(), true)

    suspend fun <T> delete(path: String, deserializer: DeserializationStrategy<T>): T =
        send("DELETE", path, null, deserializer, emptyMap(), true)

    private suspend fun <T> send(
        method: String, path: String, body: String?, des: DeserializationStrategy<T>,
        query: Map<String, String>, authenticated: Boolean,
    ): T {
        val url = url(path, query)
        var token = if (authenticated) bearer?.accessToken() else null
        var refreshed = false
        var attempt = 0
        while (true) {
            attempt++
            val response = try {
                execute(build(method, url, body, token))
            } catch (e: ApiException) {
                if (e is ApiException.Offline || e is ApiException.Timeout) {
                    if (method == "GET" && attempt < retry.maxAttempts) { backoff(attempt, null); continue }
                }
                throw e
            }
            val r = response
            when {
                r.code in 200..299 -> return decode(r.text, des)
                r.code == 401 && authenticated && token != null && !refreshed -> {
                    refreshed = true
                    token = bearer?.refreshAfterUnauthorized(token!!) ?: throw ApiException.SessionEnded()
                }
                r.code == 401 && authenticated && refreshed -> throw ApiException.SessionEnded()
                method == "GET" && r.code in setOf(502, 503, 504) && attempt < retry.maxAttempts -> backoff(attempt, r.retryAfter)
                else -> throw map(r.code, r.text, r.retryAfter)
            }
        }
    }

    private fun build(method: String, url: HttpUrl, body: String?, token: String?): Request {
        val rb = Request.Builder().url(url).header("Accept", "application/json")
        if (token != null) rb.header("Authorization", "Bearer $token")
        val json = "application/json".toMediaType()
        when (method) {
            "GET" -> rb.get()
            "DELETE" -> rb.delete()
            else -> rb.method(method, (body ?: "{}").toRequestBody(json))
        }
        return rb.build()
    }

    /** Resolve a Home-relative path for a raw (non-JSON) transfer such as an offline download. */
    fun urlFor(path: String): HttpUrl = url(path)

    /** A fully-read response. The body is read inside the call so coroutine cancellation aborts a slow body too. */
    private class Raw(val code: Int, val text: String, val retryAfter: Long?)

    private suspend fun execute(request: Request): Raw = suspendCancellableCoroutine { cont: CancellableContinuation<Raw> ->
        val call: Call = http.newCall(request)
        cont.invokeOnCancellation { call.cancel() }
        call.enqueue(object : Callback {
            override fun onFailure(call: Call, e: IOException) {
                if (cont.isCancelled) return
                cont.resumeWithException(if (e is SocketTimeoutException || e.message?.contains("timeout", true) == true) ApiException.Timeout(e) else ApiException.Offline(e))
            }
            override fun onResponse(call: Call, response: Response) {
                val raw = try {
                    response.use { Raw(it.code, it.body?.string().orEmpty(), it.header("Retry-After")?.toLongOrNull()) }
                } catch (e: IOException) {
                    if (!cont.isCancelled) cont.resumeWithException(if (e is SocketTimeoutException) ApiException.Timeout(e) else ApiException.Offline(e))
                    return
                }
                if (!cont.isCancelled) cont.resume(raw) { _, _, _ -> }
            }
        })
    }

    private suspend fun backoff(attempt: Int, retryAfterSeconds: Long?) {
        val ms = retryAfterSeconds?.times(1000)?.coerceAtMost(retry.maxDelayMs)
            ?: (retry.baseDelayMs shl (attempt - 1)).coerceAtMost(retry.maxDelayMs)
        delay(ms)
    }

    private fun <T> decode(text: String, des: DeserializationStrategy<T>): T = try {
        val root: JsonElement = HelixJson.parseToJsonElement(text)
        val obj = root.jsonObject
        if (obj["ok"]?.toString() != "true") throw ApiException.Protocol("Unexpected response from your Home.")
        HelixJson.decodeFromJsonElement(des, obj["data"] ?: throw ApiException.Protocol("Unexpected response from your Home."))
    } catch (e: ApiException) { throw e } catch (e: Exception) { throw ApiException.Protocol("Unexpected response from your Home.") }

    private fun map(status: Int, text: String, retryAfter: Long?): ApiException {
        val env = runCatching { HelixJson.decodeFromString(ErrorEnvelope.serializer(), text) }.getOrNull()
        val msg = env?.error?.take(200) ?: "Request failed ($status)"
        return when {
            env?.code == "session_ended" -> ApiException.SessionEnded()
            status == 401 -> ApiException.Unauthorized(msg)
            status == 403 -> ApiException.Forbidden(msg, env?.code)
            status == 404 -> ApiException.NotFound(msg)
            status == 409 -> ApiException.Conflict(env?.code, msg, text.take(8_000))
            status == 429 -> ApiException.RateLimited(retryAfter)
            // The Home's definitive refusals to prepare an optimized copy (e.g. 507 no room) are not transient server faults.
            env?.code?.startsWith("artifact_") == true -> ApiException.Client(status, msg, env.code)
            status >= 500 -> ApiException.Server(status, msg)
            else -> ApiException.Client(status, msg, env?.code)
        }
    }

    companion object {
        /** Capability negotiation: refuse Homes older than this client understands. */
        const val MIN_API_VERSION = 1
    }
}
