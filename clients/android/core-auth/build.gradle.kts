plugins { kotlin("jvm"); kotlin("plugin.serialization") }
kotlin { jvmToolchain(21) }
tasks.test { useJUnitPlatform() }
dependencies {
    api(project(":core-network"))
    testImplementation(kotlin("test"))
    testImplementation("com.squareup.okhttp3:mockwebserver:4.12.0")
    testImplementation("org.jetbrains.kotlinx:kotlinx-coroutines-test:1.9.0")
}

// Real-Home qualification: runs against an isolated Helix instance (HELIX_QUALIFY_URL). Never part of "test",
// and fails (not skips) when the Home is not provided.
tasks.register<Test>("qualifyRealHome") {
    useJUnitPlatform { includeTags("real-home") }
    testClassesDirs = sourceSets["test"].output.classesDirs
    classpath = sourceSets["test"].runtimeClasspath
    environment("HELIX_QUALIFY_URL", System.getenv("HELIX_QUALIFY_URL") ?: "")
    environment("HELIX_QUALIFY_ADMIN", System.getenv("HELIX_QUALIFY_ADMIN") ?: "")
    environment("HELIX_QUALIFY_USER", System.getenv("HELIX_QUALIFY_USER") ?: "")
    environment("HELIX_QUALIFY_PASSWORD", System.getenv("HELIX_QUALIFY_PASSWORD") ?: "")
    outputs.upToDateWhen { false }
}
tasks.test { useJUnitPlatform { excludeTags("real-home") } }
