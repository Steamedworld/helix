plugins {
    id("com.android.library")
    kotlin("android")
    id("org.jetbrains.kotlin.plugin.compose")
}
// Cinema OS VIII presentation layer: tokens, type, Thread, Stage, Keys and the phone / tablet / TV screens.
// It depends only on Compose and talks to data through CinemaSource; it contains no demonstration data.
android {
    namespace = "app.helix.cinema"
    compileSdk = 35
    defaultConfig { minSdk = 26 }
    compileOptions { sourceCompatibility = JavaVersion.VERSION_17; targetCompatibility = JavaVersion.VERSION_17 }
    kotlinOptions { jvmTarget = "17" }
    buildFeatures { compose = true }
}
dependencies {
    val composeBom = platform("androidx.compose:compose-bom:2024.12.01")
    api(composeBom)
    api("androidx.compose.ui:ui"); api("androidx.compose.foundation:foundation")
    api("androidx.compose.material:material-icons-extended") // glyphs only; no Material components are used
    api("androidx.compose.ui:ui-tooling-preview")
    api("androidx.activity:activity-compose:1.9.3")
}
