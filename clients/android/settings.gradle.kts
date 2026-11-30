rootProject.name = "helix-android"

pluginManagement {
    repositories { gradlePluginPortal(); mavenCentral() }
}
dependencyResolutionManagement {
    repositoriesMode.set(RepositoriesMode.PREFER_SETTINGS)
    repositories {
        mavenCentral()
        // Android modules (Phase 2+) additionally need Google's Maven repository and an Android SDK;
        // see docs/wave-iv/ANDROID_BUILD.md. The core modules below are plain Kotlin/JVM and build anywhere.
        if (providers.gradleProperty("withAndroid").isPresent) google()
    }
}

// Platform-independent client foundation: pure Kotlin/JVM so it is unit-testable without an Android SDK.
include(":core-model", ":core-network", ":core-auth", ":core-design")
