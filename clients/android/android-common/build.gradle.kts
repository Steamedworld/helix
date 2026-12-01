plugins {
    id("com.android.library")
    kotlin("android")
    id("org.jetbrains.kotlin.plugin.compose")
}
android {
    namespace = "app.helix.android"
    compileSdk = 35
    defaultConfig { minSdk = 26 }
    compileOptions { sourceCompatibility = JavaVersion.VERSION_17; targetCompatibility = JavaVersion.VERSION_17 }
    kotlinOptions { jvmTarget = "17" }
    buildFeatures { compose = true }
    testOptions { unitTests.isIncludeAndroidResources = true }
}
dependencies {
    api(project(":core-playback"))
    api(project(":core-offline"))
    api(project(":core-cast"))
    api(project(":core-design"))
    val composeBom = platform("androidx.compose:compose-bom:2024.12.01")
    api(composeBom)
    api("androidx.compose.ui:ui"); api("androidx.compose.foundation:foundation"); api("androidx.compose.material3:material3")
    api("androidx.compose.material:material-icons-extended"); api("androidx.compose.ui:ui-tooling-preview")
    api("androidx.activity:activity-compose:1.9.3"); api("androidx.navigation:navigation-compose:2.8.5")
    api("androidx.lifecycle:lifecycle-viewmodel-compose:2.8.7"); api("androidx.lifecycle:lifecycle-runtime-compose:2.8.7")
    api("androidx.media3:media3-exoplayer:1.5.1"); api("androidx.media3:media3-ui:1.5.1"); api("androidx.media3:media3-session:1.5.1")
    api("androidx.media3:media3-datasource-okhttp:1.5.1")
    api("io.coil-kt:coil-compose:2.7.0")
    api("androidx.work:work-runtime-ktx:2.10.0")
    testImplementation(kotlin("test")); testImplementation("junit:junit:4.13.2")
}
