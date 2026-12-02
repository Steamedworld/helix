plugins {
    id("com.android.application")
    kotlin("android")
    id("org.jetbrains.kotlin.plugin.compose")
}
val helixVersion = file("$rootDir/VERSION").readText().trim()
android {
    namespace = "app.helix.mobile"
    compileSdk = 35
    defaultConfig {
        applicationId = "app.helix.mobile"
        minSdk = 26; targetSdk = 35
        versionCode = 4000; versionName = helixVersion
    }
    buildTypes {
        // Design-evaluation builds coexist with the qualified install: separate application id, never replaces app.helix.*.
        debug { applicationIdSuffix = ".cinema"; versionNameSuffix = "-cinema-demo" }
        // No signing config here: development artifacts are debug-signed by the Android tooling's throw-away key.
        // Production signing keys are never created or stored in this repository.
        release { isMinifyEnabled = true; proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"), "proguard-rules.pro") }
    }
    compileOptions { sourceCompatibility = JavaVersion.VERSION_17; targetCompatibility = JavaVersion.VERSION_17 }
    kotlinOptions { jvmTarget = "17" }
    buildFeatures { compose = true; buildConfig = true }
    packaging { resources.excludes += "/META-INF/{AL2.0,LGPL2.1}" }
    testOptions { unitTests.isIncludeAndroidResources = true }
}
dependencies {
    implementation(project(":android-common"))
    debugImplementation("androidx.compose.ui:ui-tooling")
    // Cinema OS VIII design-evaluation build: presentation layer + demonstration adapter, debug only (never in release).
    debugImplementation(project(":cinema-ui"))
    debugImplementation(project(":cinema-demo"))
    testImplementation(kotlin("test")); testImplementation("junit:junit:4.13.2")
}
