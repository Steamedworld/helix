package app.helix.tv

import android.app.Application
import app.helix.android.AppContainer
import app.helix.android.Helix
import app.helix.model.DevicePlatform

class HelixTvApplication : Application() {
    override fun onCreate() {
        super.onCreate()
        val devHosts = if (BuildConfig.DEBUG) setOf("10.0.2.2", "127.0.0.1", "localhost") else emptySet()
        Helix.container = AppContainer(this, DevicePlatform.AndroidTv, devHosts)
    }
}
