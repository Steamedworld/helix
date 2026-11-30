package app.helix.android

import android.content.Context
import android.os.Build
import app.helix.auth.*
import app.helix.data.HelixApi
import app.helix.model.DeviceInfo
import app.helix.model.DevicePlatform
import app.helix.network.DevelopmentExceptions
import app.helix.network.HomeAddress
import okhttp3.OkHttpClient
import java.io.File

/**
 * Process-wide wiring. Credentials live only in the Keystore-encrypted store; the Home address (not secret) is in
 * plain preferences. [devCleartextHosts] is empty in release builds; debug builds may list isolated qualification hosts.
 */
class AppContainer(
    private val context: Context,
    val platform: DevicePlatform,
    private val devCleartextHosts: Set<String> = emptySet(),
) {
    private val prefs = context.getSharedPreferences("helix", Context.MODE_PRIVATE)
    val store: TokenStore = EncryptedFileTokenStore(File(context.filesDir, "session.bin"), AndroidKeystoreCipher())
    /** Plain client for artwork and signed media URLs: no credentials are ever attached to it. */
    val mediaClient: OkHttpClient = OkHttpClient()
    private val dev = DevelopmentExceptions(devCleartextHosts)

    var homeUrl: String?
        get() = prefs.getString("home_url", null)
        set(v) { prefs.edit().apply { if (v == null) remove("home_url") else putString("home_url", v) }.apply(); managerCache = null }

    private var managerCache: Pair<String, SessionManager>? = null

    fun parseAddress(input: String) = HomeAddress.parse(input, dev)

    /** The session manager for the saved Home (null when none is saved). */
    fun manager(): SessionManager? {
        val url = homeUrl ?: return null
        managerCache?.takeIf { it.first == url }?.let { return it.second }
        return SessionManager(parseAddress(url), store).also { managerCache = url to it }
    }

    fun api(): HelixApi? = manager()?.let { HelixApi(it.http) }

    /** Per-TV casting choices (default: off). Stored on this device only. */
    inner class CastPrefs {
        var enabled: Boolean
            get() = prefs.getBoolean("cast_receiver", false)
            set(v) { prefs.edit().putBoolean("cast_receiver", v).apply() }
        var autoAccept: Boolean
            get() = prefs.getBoolean("cast_auto_accept", false)
            set(v) { prefs.edit().putBoolean("cast_auto_accept", v).apply() }
    }
    fun castPrefs() = CastPrefs()

    val offline: OfflineHub by lazy { OfflineHub(context, this) }

    fun deviceInfo() = DeviceInfo("${Build.MANUFACTURER} ${Build.MODEL}".trim().ifBlank { "Android device" }, platform.wire)
}

/** Set once by each app's Application class. */
object Helix { lateinit var container: AppContainer }
