package app.helix.mobile

import android.app.Application
import app.helix.android.AppContainer
import app.helix.android.Helix
import app.helix.model.DevicePlatform

class HelixApplication : Application() {
    override fun onCreate() {
        super.onCreate()
        // Cleartext is possible only in debug builds and only for the loopback/emulator hosts listed here
        // (and permitted by the debug-only network security config). Release builds pass an empty set.
        val devHosts = if (BuildConfig.DEBUG) setOf("10.0.2.2", "127.0.0.1", "localhost") else emptySet()
        val tablet = resources.configuration.smallestScreenWidthDp >= 600
        Helix.container = AppContainer(this, if (tablet) DevicePlatform.AndroidTablet else DevicePlatform.AndroidPhone, devHosts)
    }
}
