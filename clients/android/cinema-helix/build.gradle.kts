plugins {
    id("com.android.library")
    kotlin("android")
    id("org.jetbrains.kotlin.plugin.compose")
    kotlin("plugin.serialization")
}
// PRODUCTION ADAPTER: Cinema OS presentation (:cinema-ui) over the Wave VI platform (:android-common): the Helix session,
// HelixApi, the Media3 engine, OfflineHub/MediaVault and Helix Connect. It contains no fixtures and never falls back to
// demonstration data. Release builds link this module; :cinema-demo stays debug only.
android {
    namespace = "app.helix.cinema.helix"
    compileSdk = 35
    defaultConfig { minSdk = 26 }
    compileOptions { sourceCompatibility = JavaVersion.VERSION_17; targetCompatibility = JavaVersion.VERSION_17 }
    kotlinOptions { jvmTarget = "17" }
    buildFeatures { compose = true }
    testOptions { unitTests.isReturnDefaultValues = true }
}
dependencies {
    api(project(":cinema-ui"))
    api(project(":android-common"))
    testImplementation(kotlin("test")); testImplementation("junit:junit:4.13.2")
    testImplementation("com.squareup.okhttp3:mockwebserver:4.12.0")
}
