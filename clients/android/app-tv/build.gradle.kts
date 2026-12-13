plugins {
    id("com.android.application")
    kotlin("android")
    id("org.jetbrains.kotlin.plugin.compose")
}
val helixVersion = file("$rootDir/VERSION").readText().trim()
android {
    if (providers.gradleProperty("withFocusTests").isPresent) sourceSets.getByName("test").java.srcDir("src/focusTest/kotlin")
    namespace = "app.helix.tv"
    compileSdk = 35
    defaultConfig {
        applicationId = "app.helix.tv"
        minSdk = 26; targetSdk = 35
        versionCode = 4001; versionName = helixVersion
    }
    buildTypes {
        // Integration builds coexist with the qualified Wave VI install: separate application id, never replaces app.helix.*.
        // Wave X: -PhelixQualSuffix=.xqual gives a qualification build its own application id, so it can sit beside every earlier install.
        val qualSuffix = (project.findProperty("helixQualSuffix") as String?)?.takeIf { Regex("\\.[a-z][a-z0-9]{2,15}").matches(it) }
        debug { applicationIdSuffix = qualSuffix ?: ".cinema"; versionNameSuffix = if (qualSuffix != null) "-qual" else "-cinema" }
        // No signing config here: development artifacts are debug-signed by the Android tooling's throw-away key.
        // Production signing keys are never created or stored in this repository.
        release { isMinifyEnabled = true; proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"), "proguard-rules.pro") }
    }
    compileOptions { sourceCompatibility = JavaVersion.VERSION_17; targetCompatibility = JavaVersion.VERSION_17 }
    kotlinOptions { jvmTarget = "17" }
    buildFeatures { compose = true; buildConfig = true }
    packaging { resources.excludes += "/META-INF/{AL2.0,LGPL2.1}" }
    testOptions { unitTests.isIncludeAndroidResources = true; unitTests.isReturnDefaultValues = true }
}
dependencies {
    implementation(project(":android-common"))
    debugImplementation("androidx.compose.ui:ui-tooling")
    // Cinema OS over the Wave VI platform (release and debug). The demonstration adapter is debug only, never in release.
    implementation(project(":cinema-helix"))
    debugImplementation(project(":cinema-demo"))
    testImplementation(kotlin("test")); testImplementation("junit:junit:4.13.2")
    if (providers.gradleProperty("withFocusTests").isPresent) {
        // Compose focus tests under Robolectric (JVM, no emulator). Opt-in: needs ~100 MB of extra artifacts.
        testImplementation("org.robolectric:robolectric:4.14.1")
        testImplementation(platform("androidx.compose:compose-bom:2024.12.01"))
        testImplementation("androidx.compose.ui:ui-test-junit4")
        debugImplementation("androidx.compose.ui:ui-test-manifest")
    }
}
