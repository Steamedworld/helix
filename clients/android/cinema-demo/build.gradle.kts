plugins {
    id("com.android.library")
    kotlin("android")
    id("org.jetbrains.kotlin.plugin.compose")
}
// DEMONSTRATION ADAPTER: deterministic, fictional data and review artwork behind CinemaSource.
// Apps depend on this module with debugImplementation only, so release builds contain none of it.
// The fixtures and artwork have a single source of truth: the web demo directory.
val webDemo = rootDir.resolve("../../packages/frontend/src/cinema/demo")
val copyDemoAssets by tasks.registering(Copy::class) {
    from(webDemo) { include("fixtures.json", "artIndex.json", "ART-NOTICE.md", "art/**/*.jpg") }
    into(layout.buildDirectory.dir("generated/demoAssets"))
}
// Every task that reads the generated assets directory must run after the copy (a bare srcDir drops this dependency).
tasks.configureEach { if (name != "copyDemoAssets" && (name.contains("Assets") || name.startsWith("lint") || name.contains("Lint") || name.contains("Test"))) dependsOn(copyDemoAssets) }
android {
    namespace = "app.helix.cinema.demo"
    compileSdk = 35
    defaultConfig { minSdk = 26 }
    compileOptions { sourceCompatibility = JavaVersion.VERSION_17; targetCompatibility = JavaVersion.VERSION_17 }
    kotlinOptions { jvmTarget = "17" }
    buildFeatures { compose = true }
    sourceSets["main"].assets.srcDir(layout.buildDirectory.dir("generated/demoAssets"))
    testOptions { unitTests { isIncludeAndroidResources = true; all {
        it.jvmArgs("-Xmx2g")
        // Optional offline Robolectric runtime (-ProbolectricDir=/path with the android-all jar), for CI proxies that rate-limit Maven Central.
        providers.gradleProperty("robolectricDir").orNull?.let { d -> it.systemProperty("robolectric.offline", "true"); it.systemProperty("robolectric.dependency.dir", d) }
    } } }
}
dependencies {
    api(project(":cinema-ui"))
    testImplementation(kotlin("test")); testImplementation("junit:junit:4.13.2")
    testImplementation("org.robolectric:robolectric:4.14.1")
    testImplementation("androidx.compose.ui:ui-test-junit4")
    debugImplementation("androidx.compose.ui:ui-test-manifest")
}
